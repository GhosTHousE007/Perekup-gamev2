"""«С нуля до империи»: сюжет, статус и жизнь, музей легенд, сезоны с районами, онлайн-аукцион.

Здесь только данные и чистая логика. Таблицы, деньги и эндпоинты — в main.py.
"""
import hashlib
import math
import random
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

MSK = timezone(timedelta(hours=3))

# ---------------- сюжет ----------------
START_MONEY = 50_000
START_DEBT = 200_000
STO_PRICE = 1_500_000          # лицензия СТО: мастерская начинает брать клиентов
SALON_PRICE = 25_000_000       # свой автосалон
STO_DAY = 15_000               # доход СТО за игровые сутки
SALON_DAY = 150_000            # доход автосалона за игровые сутки
BIZ_CAP_DAYS = 7               # больше недели доход не копится — надо забирать

CHAPTERS = [
    {"key": "debt", "n": 1, "icon": "💸", "title": "Долг",
     "story": "Ты приехал в город с 50 000 ₽ в кармане и долгом 200 000 ₽ перед Ашотом. Машины нет, "
              "знакомых нет. Ашот ждёт деньги. Покупай дешёвые «вёдра», чини и продавай — и закрой долг.",
     "reward": {"money": 30_000, "xp": 300}, "unlock": "Жильё и номера — первые шаги к статусу"},
    {"key": "garage", "n": 2, "icon": "🅿️", "title": "Свой гараж",
     "story": "Долг закрыт — теперь работаешь на себя. Перекупу нужен свой гараж: чем больше мест, "
              "тем больше машин крутится одновременно.",
     "reward": {"money": 150_000, "xp": 600}, "unlock": "Лицензия СТО"},
    {"key": "sto", "n": 3, "icon": "🔧", "title": "СТО",
     "story": "Ты уже чинишь машины лучше многих сервисов. Пора брать чужие машины в ремонт: "
              "открой СТО — она приносит деньги каждый день, даже пока ты на осмотрах.",
     "reward": {"money": 500_000, "xp": 1200}, "unlock": "Свой автосалон"},
    {"key": "salon", "n": 4, "icon": "🏬", "title": "Автосалон",
     "story": "Гаражом и СТО ты уже не удивишь. Свой автосалон — витрина, клиенты и большие деньги. "
              "С него начинается империя.",
     "reward": {"money": 3_000_000, "xp": 3000}, "unlock": "Финальная глава — музей легенд"},
    {"key": "empire", "n": 5, "icon": "🏛️", "title": "Империя",
     "story": "Деньги есть у многих. Легенд — ни у кого. Десять машин, о которых рассказывают байки: "
              "собери их все в своём музее и стань «Легендой рынка».",
     "reward": {"money": 0, "xp": 10_000, "title": "Легенда рынка"}, "unlock": "Титул «Легенда рынка»"},
]


def chapter_goals(key, v):
    """Цели главы по текущим значениям v. Возвращает [{title, value, goal}]."""
    if key == "debt":
        total = v["debt_total"]
        return [{"title": f"Погаси долг {total:,} ₽".replace(",", " "), "value": total - v["debt"], "goal": total, "money": True}]
    if key == "garage":
        return [{"title": "Расширь гараж до 3 мест", "value": v["slots"], "goal": 3},
                {"title": "Продай 10 машин", "value": v["sold"], "goal": 10}]
    if key == "sto":
        return [{"title": "Открой мастерскую", "value": v["workshops"], "goal": 1},
                {"title": "Замени 50 деталей", "value": v["repairs"], "goal": 50},
                {"title": "Купи лицензию СТО", "value": int(v["sto"]), "goal": 1}]
    if key == "salon":
        return [{"title": "Открой автосалон", "value": int(v["salon"]), "goal": 1},
                {"title": "Продай 50 машин", "value": v["sold"], "goal": 50}]
    if key == "empire":
        return [{"title": "Собери 10 легенд в музее", "value": v["museum"], "goal": MUSEUM_SLOTS}]
    return []


# ---------------- статус и жизнь ----------------
HOUSES = [
    {"key": "dorm", "icon": "🏚️", "title": "Общага", "price": 0, "sub": "Койка у окна и общая кухня. Отсюда начинают все."},
    {"key": "room", "icon": "🚪", "title": "Комната в коммуналке", "price": 150_000, "sub": "Своя дверь и замок. Соседи шумят, но жить можно."},
    {"key": "studio", "icon": "🏠", "title": "Однушка на окраине", "price": 1_500_000, "sub": "Своя кухня и парковка у подъезда."},
    {"key": "flat", "icon": "🏢", "title": "Двушка в центре", "price": 6_000_000, "sub": "Вид на проспект, до авторынка — 10 минут."},
    {"key": "house", "icon": "🏡", "title": "Таунхаус", "price": 18_000_000, "sub": "Свой двор и тёплый гараж на две машины."},
    {"key": "penthouse", "icon": "🌆", "title": "Пентхаус", "price": 60_000_000, "sub": "Панорамные окна над городом. Вершина."},
]
HOUSE_IDX = {h["key"]: i for i, h in enumerate(HOUSES)}

PLATE_LETTERS = "АВЕКМНОРСТУХ"
REGIONS = {"Москва": ["77", "97", "177", "777", "197"], "Санкт-Петербург": ["78", "98", "178"], "Нижний Новгород": ["52", "152"],
           "Казань": ["16", "116"], "Екатеринбург": ["66", "96"], "Воронеж": ["36", "136"], "Ростов-на-Дону": ["61", "161"],
           "Краснодар": ["23", "93", "123"], "Ставрополь": ["26", "126"], "Сочи": ["23", "93", "193"], "Калининград": ["39", "139"]}
PLATE_TIERS = [
    {"tier": 0, "name": "Обычный", "price": (15_000, 40_000)},
    {"tier": 1, "name": "Красивый", "price": (250_000, 900_000)},
    {"tier": 2, "name": "Зеркальный", "price": (1_500_000, 4_000_000)},
    {"tier": 3, "name": "Блатной", "price": (6_000_000, 15_000_000)},
    {"tier": 4, "name": "Легендарный", "price": (30_000_000, 60_000_000)},
]


def _rp(rng, lo, hi, step):
    return int(round(rng.uniform(lo, hi) / step) * step)


def plate_offers(pid, day, city):
    """Номера в продаже сегодня (у каждого игрока свой набор, меняется раз в день)."""
    rng = random.Random(f"plates:{pid}:{day}")
    regions = REGIONS.get(city or "Москва", REGIONS["Москва"])
    L = lambda: rng.choice(PLATE_LETTERS)
    out = []
    for _ in range(4):           # обычные
        out.append((f"{L()}{rng.randint(1, 999):03d}{L()}{L()}", rng.choice(regions), 0))
    d = rng.choice("123456789")
    out.append((f"{L()}{d * 3}{L()}{L()}", rng.choice(regions), 1))                       # три одинаковые цифры
    a = rng.choice(PLATE_LETTERS)
    out.append((f"{a}{rng.choice(['001', '007', '100', '555', '888'])}{a}{a}", rng.choice(regions), 2))   # одинаковые буквы
    s = rng.choice(["АМР", "ЕКХ", "ООО", "ВОР", "ННН", "ХХХ"])
    out.append((f"{s[0]}{rng.choice(['001', '777', '077', '700'])}{s[1:]}", rng.choice(regions), 3))      # «блатные» серии
    top = rng.choice(["А", "О", "Е", "М"])
    out.append((f"{top}001{top}{top}", regions[0], 4))              # легендарный
    res = []
    for num, reg, tier in out:
        lo, hi = PLATE_TIERS[tier]["price"]
        res.append({"plate": f"{num} {reg}", "tier": tier, "tier_name": PLATE_TIERS[tier]["name"],
                    "price": _rp(rng, lo, hi, 5_000 if tier == 0 else 50_000)})
    return res


def plate_tier(plate):
    """Насколько номер «красивый» (для статуса), по самому номеру."""
    if not plate:
        return 0
    body = plate.split(" ")[0]
    if len(body) != 6:
        return 0
    letters, digits = body[0] + body[4:], body[1:4]
    if digits == "001" and len(set(letters)) == 1:
        return 4
    if letters in ("АМР", "ЕКХ", "ООО", "ВОР", "ННН", "ХХХ"):
        return 3
    if len(set(letters)) == 1:
        return 2
    if len(set(digits)) == 1:
        return 1
    return 0


def prestige(house_key, plate, biz_count, museum):
    """Очки статуса: жильё, номер, бизнес и музей."""
    return HOUSE_IDX.get(house_key or "dorm", 0) * 20 + plate_tier(plate) * 15 + biz_count * 25 + museum * 50


PRESTIGE_TITLES = [(0, "Никто"), (20, "Свой человек"), (60, "Уважаемый"), (120, "Серьёзный человек"),
                   (200, "Хозяин района"), (320, "Олигарх"), (500, "Легенда")]


def prestige_title(points):
    t = PRESTIGE_TITLES[0][1]
    for p, name in PRESTIGE_TITLES:
        if points >= p:
            t = name
    return t


# ---------------- музей легенд ----------------
MUSEUM_SLOTS = 10
# Легенды: где появляются (where: market — обычный авторынок, auction — скрытый лот онлайн-торгов),
# машина (brand/model/year/body/цвет/value/plate), история и подсказка, где искать.
# Постаментов 10: готовые легенды стоят по порядку, остальные постаменты — «Скоро».
LEGENDS = [
    {"key": "kopeika", "where": "market", "name": "ВАЗ-2101 «Копейка за миллиард»", "brand": "ВАЗ",
     "model": "2101 «Копейка за миллиард»", "year": 1970, "body": "sedan", "color": "Белый", "color_hex": "#e9ecef",
     "value": 1_000_000_000, "plate": "П000ЕР", "mileage": 1970,
     "story": "Кузов самой первой «копейки» 1970 года на шасси болида Формулы: V10, 1000 л.с., 0–100 за 2,4 с. "
              "Собрал безымянный тольяттинский перекуп, который перепродал одну и ту же машину тысячу раз. "
              "Ты начинал с ведра за 50 тысяч — и закончил «копейкой» за миллиард. Круг замкнулся.",
     "hint": "Иногда появляется на обычном авторынке. Цена — ровно 1 000 000 000 ₽"},
    {"key": "oom500", "where": "auction", "name": "BMW M5 E34 «ООМ 500»", "brand": "BMW", "model": "M5 E34 «ООМ 500»",
     "year": 1992, "body": "sedan", "color": "Чёрный", "color_hex": "#26282d", "value": 25_000_000, "plate": "ООМ 500",
     "mileage": 412_000,
     "story": "Та самая «пятёрка» Георгия Тевзадзе с номером ООМ 500. Рядная «шестёрка» S38, механика, "
              "сотни тысяч километров по видео — и ни одной лишней детали. Икона русского автоютуба.",
     "hint": "Собери её мотор из редких деталей битых машин. Или поймай на онлайн-торгах"},
    {"key": "supra", "where": "auction", "name": "Toyota Supra A80 «10 секунд»", "brand": "Toyota",
     "model": "Supra A80 «10 секунд»", "year": 1994, "body": "coupe", "color": "Оранжевый", "color_hex": "#e8742a",
     "value": 60_000_000, "plate": "", "mileage": 38_000,
     "story": "Оранжевая «Супра» того самого копа под прикрытием из фильма про уличные гонки. 2JZ, "
              "наклейки на боках и обещание «машины на десять секунд». Должна была уйти за долги — ушла в легенды.",
     "hint": "Её выставляют на больших онлайн-торгах: суббота, 20:00 по Москве"},
    {"key": "detochkin", "where": "auction", "name": "ГАЗ-21 «Волга» Деточкина", "brand": "ГАЗ",
     "model": "21 «Волга» Деточкина", "year": 1962, "body": "sedan", "color": "Серый", "color_hex": "#6f7782",
     "value": 15_000_000, "plate": "", "mileage": 96_000,
     "story": "«Волга», которую страховой агент угнал у спекулянта и продал, а деньги перевёл в детский дом. "
              "Единственная машина в музее, на которой перекупы не заработали ни копейки.",
     "hint": "Отдай детскому дому прибыль с десяти машин. Или поймай на онлайн-торгах"},
    {"key": "vladivostok", "where": "auction", "name": "Toyota Mark II JZX100 «Владивосток»", "brand": "Toyota",
     "model": "Mark II JZX100 «Владивосток»", "year": 1998, "body": "sedan", "color": "Белый", "color_hex": "#e9ecef",
     "value": 12_000_000, "plate": "", "mileage": 230_000,
     "story": "Правый руль, 1JZ-GTE и паром из Японии. Королева дрифта на набережной Владивостока, "
              "пережившая три «закона о правом руле» и ни одного ремонта кузова.",
     "hint": "Стоит в старом гараже: выкупи и восстанови. Или поймай на онлайн-торгах"},
    {"key": "w140", "where": "auction", "name": "Mercedes-Benz S600 W140 «Шестисотый»", "brand": "Mercedes-Benz",
     "model": "S600 W140 «Шестисотый»", "year": 1995, "body": "sedan", "color": "Чёрный", "color_hex": "#1d1f24",
     "value": 40_000_000, "plate": "", "mileage": 87_000,
     "story": "Главная машина девяностых: V12 на шесть литров, двойные стёкла и доводчики дверей. "
              "Про «шестисотый» сочиняли анекдоты, а на авторынке перед ним снимали шапки. "
              "Этот почти тридцать лет простоял в тёплом гараже и выглядит так, будто его только что пригнали из Штутгарта.",
     "hint": "Приезжает к хозяину пентхауса и блатного номера. Или поймай на онлайн-торгах"},
    {"key": "smotra", "where": "auction", "name": "BMW M5 E60 «Smotra»", "brand": "BMW", "model": "M5 E60 «Smotra»",
     "year": 2006, "body": "sedan", "color": "Чёрный", "color_hex": "#26282d", "value": 20_000_000, "plate": "",
     "mileage": 160_000,
     "story": "V10 на 507 сил и эпоха ночных заездов по Москве. Машина, с которой для целого поколения "
              "начался русский автоютуб.",
     "hint": "Позови десять друзей в игру. Или поймай на онлайн-торгах"},
    {"key": "e38", "where": "auction", "name": "BMW 750iL E38 «Бумер»", "brand": "BMW", "model": "750iL E38 «Бумер»",
     "year": 1999, "body": "sedan", "color": "Чёрный", "color_hex": "#1b1d22", "value": 30_000_000, "plate": "",
     "mileage": 140_000,
     "story": "Чёрная длинная «семёрка» с V12 — та самая, после которой все BMW в стране стали «бумерами». "
              "Ксенон, телефон в подлокотнике и репутация машины, которую на трассе лучше пропустить вперёд.",
     "hint": "Лучшему игроку сильнейшей команды страны в войне районов. Или поймай на онлайн-торгах"},
]
LEGEND_BY_KEY = {lg["key"]: lg for lg in LEGENDS}
AUCTION_LEGENDS = [lg for lg in LEGENDS if lg["where"] == "auction"]
# Легенды, которые убрали из музея, и на что их меняем у тех, кто уже успел их собрать.
RETIRED = {"stalin": "w140"}
RETIRED_NAMES = {"stalin": "ЗИС-115С «Сталинский броневик»"}

# 3D-модели экспонатов (файлы в static/models). hd — полная модель для осмотра, ld — лёгкая для зала.
# credit — автор и лицензия (для CC BY подпись обязательна, её видно на табличке в музее).
# Легенда без модели стоит под чехлом с табличкой «На реставрации», её история открывается как раньше.
def _sf(key, author, uid, lic="CC BY 4.0", v=None):
    """Модель легенды с Sketchfab: полная (капот, двери, багажник открываются; салон) и лёгкая для зала.
    v — своя версия файла, если пересобрали только эту модель (чтобы остальные не качать заново)."""
    v = v or MODELS_V
    return {"hd": f"legends/{key}.bin?v={v}", "ld": f"legends/{key}_ld.bin?v={v}",
            "credit": {"author": author, "license": lic + ", изменена", "url": f"https://sketchfab.com/3d-models/{uid}"}}


MODELS_V = 2
LEGEND_MODELS = {
    "kopeika": _sf("kopeika", "ivantrevojny", "906d7cb2312f43f1bfd302da56d7d34c", "Sketchfab Free Standard"),
    # та же E34, что во всей игре, но целиком: салон, мотор, двери, капот и багажник открываются
    "oom500": {"hd": f"legends/oom500.bin?v={MODELS_V}", "ld": f"legends/oom500_ld.bin?v={MODELS_V}"},
    "supra": _sf("supra", "sudhakar2378", "172e4b0b890a463e80e4dc483fffe7a6", v=3),   # стёкла, салон, мотор, двери
    "detochkin": _sf("detochkin", "Nieve5677", "1ff56d18e9bb4af78cefbe8212711956"),
    "vladivostok": _sf("vladivostok", "own.guest", "383483429d0e43378b7e049804b08fc4"),
    "w140": _sf("w140", "Black Snow", "ad9650076f4c491eb90d65ccb1378b9a"),
    "smotra": _sf("smotra", "lostbobcat4952812", "f4e5d063bbd9473c89b5fc5f17283982"),
    "e38": _sf("e38", "DisneyCars", "327493267ab348ce98d60c5385798bd7"),
}


# Своя 3D-модель машины в игре — как CarModel.keyFor в app/static/carmodel.js: легенда или марка + модель
GAME_MODELS = ("kopeika", "supra", "detochkin", "vladivostok", "w140", "smotra", "e38", "oom500")
def _model_rules():
    """Правила «марка, модель → 3D-модель» — одни на игру и сервер: лежат в app/static/carmodel.js (MAP)."""
    src = (Path(__file__).parent / "static" / "carmodel.js").read_text(encoding="utf-8")
    src = src[src.index("const MAP = ["):src.index("const DEF = ")]
    # строчные буквы и re.A: так \b, \d и кириллица ведут себя как в браузере
    return [(re.compile(b, re.A), re.compile(m, re.A), k) for b, m, k in re.findall(r'\[/(.+?)/i, /(.+?)/i, "(\w+)"\]', src)]


MODEL_RULES = _model_rules()
BODY_MODELS = ("coupe", "wagon", "suv", "hatch", "pickup", "van", "minivan", "camry", "priora", "samara", "niva", "gwagen", "lc200", "p911", "p911rs",
               "huracan", "alphard")
_CARGO = re.compile(r"sprinter|спринтер|газель|соболь|буханка|каблук|2715", re.I)


def game_model_file(brand, model, legend=None, body=None):
    """Файл 3D-модели машины в app/static/models/: своя, самая похожая (правила MAP) или общая по кузову — как keyFor в carmodel.js."""
    b, m = (brand or "").lower(), (model or "").lower()
    key = legend if legend in GAME_MODELS else next((k for rb, rm, k in MODEL_RULES if rb.search(b) and rm.search(m)), None)
    if key is None:
        key = "minivan" if body == "van" and not _CARGO.search(f"{brand} {model}") else "camry" if body == "sedan" else body
    if key in BODY_MODELS:
        return f"bodies/{key}.bin"
    return f"legends/{key}_md.bin" if key in GAME_MODELS else "e34.bin"


def legend_model(key):
    m = LEGEND_MODELS.get(key)
    return dict(m) if m else None


def legend_lot(lg):
    """Поля лота онлайн-торгов, когда под покрывалом легенда."""
    v = lg["value"]
    step = min([50_000, 100_000, 250_000, 500_000, 1_000_000, 5_000_000], key=lambda s: abs(s - v * 0.02))
    return {"name": lg["name"], "brand": lg["brand"], "model": lg["model"], "legend": lg["key"], "plate": lg.get("plate") or "",
            "year": lg["year"], "mileage": lg["mileage"], "condition": "Отличное", "body": lg["body"],
            "gearbox": "Механика" if lg["year"] < 2000 else "Автомат", "color": lg["color"],
            "color_hex": lg["color_hex"], "owners": 1, "value": v, "step": step,
            "start": max(step, _nice(v * 0.45, step)), "est": [_nice(v * 0.8, step), _nice(v * 1.05, step)],
            "source": "Из коллекции", "defects": []}


# ---------------- сезоны и районы ----------------
SEASON_EPOCH = datetime(2026, 12, 21, tzinfo=MSK)   # понедельник: сезон — неделя, с понедельника по понедельник
SEASON_DAYS = 7

DISTRICTS = {
    "Москва": ["Центр", "Арбат", "Хамовники", "Замоскворечье", "Таганка", "Сокольники", "Измайлово", "Марьино"],
    "Санкт-Петербург": ["Центральный", "Петроградский", "Васильевский", "Адмиралтейский", "Купчино", "Приморский", "Охта"],
    "Калининград": ["Центральный", "Ленинградский", "Московский", "Балтийский", "Сельма"],
    "Сочи": ["Центр", "Адлер", "Хоста", "Лазаревское", "Красная Поляна"],
    "Казань": ["Вахитовский", "Ново-Савиновский", "Приволжский", "Советский", "Авиастроительный", "Кировский"],
    "Екатеринбург": ["Центр", "ВИЗ", "Уралмаш", "Эльмаш", "Ботаника", "Академический"],
    "Нижний Новгород": ["Нижегородский", "Автозаводский", "Сормово", "Канавинский", "Приокский", "Московский"],
}
DEFAULT_DISTRICTS = ["Центр", "Северный", "Южный", "Западный", "Восточный", "Заречный"]

SEASON_REWARDS = [
    {"what": "🥇 Топ-1 перекуп города", "reward": "25 000 000 ₽ · случайная легенда в музей 🏛️ · корона 👑 рядом с ником на всю следующую неделю"},
    {"what": "🥈 Топ-2 города", "reward": "10 000 000 ₽"},
    {"what": "🥉 Топ-3 города", "reward": "5 000 000 ₽"},
    {"what": "🏳️ Каждый свой район", "reward": "1 000 000 ₽ за район в конце сезона"},
    {"what": "👑 Все районы одного города", "reward": "Легендарное достижение «Хозяин города»"},
]
SEASON_PRIZE = {1: 25_000_000, 2: 10_000_000, 3: 5_000_000}
SEASON_PRIZE_MIN = 50          # за место в городе платим от 50 очков (≈ 5 продаж)
DISTRICT_PRIZE = 1_000_000
SEASON_LEGEND_FALLBACK = 10_000_000   # если у победителя уже все легенды — деньгами


def districts(city):
    return DISTRICTS.get(city, DEFAULT_DISTRICTS)


def season_now(now=None):
    now = now or datetime.now(MSK)
    n = max(1, int((now - SEASON_EPOCH).total_seconds() // (SEASON_DAYS * 86400)) + 1)   # всё до старта — тоже 1-й сезон
    start = SEASON_EPOCH + timedelta(days=SEASON_DAYS * (n - 1))
    return {"n": n, "start": start, "end": start + timedelta(days=SEASON_DAYS)}


def default_district(city, car_id):
    names = districts(city)
    return names[int(hashlib.md5(f"d:{city}:{car_id}".encode()).hexdigest(), 16) % len(names)]


def sale_points(price, profit):
    """Очки сезона за продажу: сама сделка + немного за крупную прибыль."""
    return 10 + min(40, max(0, int(profit or 0) // 100_000))


DISTRICT_MIN = 30             # меньше 30 очков (≈ 3 продажи) — район ничей


def _clip(poly, a, b):
    """Оставляем часть многоугольника, которая ближе к точке a, чем к b (ячейка Вороного)."""
    mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    dx, dy = b[0] - a[0], b[1] - a[1]
    side = lambda p: (p[0] - mx) * dx + (p[1] - my) * dy
    out = []
    for i, p in enumerate(poly):
        q = poly[(i + 1) % len(poly)]
        sp, sq = side(p), side(q)
        if sp <= 0:
            out.append(p)
        if (sp <= 0) != (sq <= 0):
            t = sp / (sp - sq)
            out.append((p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t))
    return out


def district_shapes(city):
    """Схема районов города: контур-«клякса», районы — ячейки Вороного, через город течёт река. SVG 300×300."""
    names = districts(city)
    rng = random.Random(f"shape:{city}")
    cx, cy = 150, 150
    ph = [rng.uniform(0, math.tau) for _ in range(3)]
    rad = lambda a: 128 * (1 + 0.07 * math.sin(3 * a + ph[0]) + 0.04 * math.sin(5 * a + ph[1]) + 0.025 * math.sin(9 * a + ph[2]))
    outline = [(cx + math.cos(math.tau * k / 72) * rad(math.tau * k / 72), cy + math.sin(math.tau * k / 72) * rad(math.tau * k / 72))
               for k in range(72)]
    n = len(names) - 1
    rot = rng.uniform(0, math.tau)
    sites = [(cx + rng.uniform(-6, 6), cy + rng.uniform(-6, 6))]
    for i in range(n):
        a = rot + math.tau * (i + rng.uniform(-0.18, 0.18)) / n
        r = rng.uniform(78, 92)
        sites.append((cx + math.cos(a) * r, cy + math.sin(a) * r))
    out = []
    for i, name in enumerate(names):
        cell = list(outline)
        for j, other in enumerate(sites):
            if j != i and cell:
                cell = _clip(cell, sites[i], other)
        if not cell:
            continue
        ax = sum(p[0] for p in cell) / len(cell)
        ay = sum(p[1] for p in cell) / len(cell)
        out.append({"name": name, "path": "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in cell) + " Z",
                    "lx": round((ax * 2 + sites[i][0]) / 3, 1), "ly": round((ay * 2 + sites[i][1]) / 3, 1)})
    # река: плавная кривая через весь город
    a = rng.uniform(0, math.pi)
    ux, uy = math.cos(a), math.sin(a)
    river = []
    for k in range(25):
        t = -150 + 300 * k / 24
        w = 18 * math.sin(t / 34 + ph[1]) + 8 * math.sin(t / 13 + ph[2])
        river.append((cx + ux * t - uy * w, cy + uy * t + ux * w))
    river_d = "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in river)
    outline_d = "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in outline) + " Z"
    return {"districts": out, "river": river_d, "outline": outline_d, "roads": _roads(city, rad)}


def _roads(city, rad):
    """Улицы для карты: кольца и лучи от центра. Свой генератор — границы районов от него не меняются."""
    rng = random.Random(f"roads:{city}")
    pt = lambda a, k: f"{150 + math.cos(a) * rad(a) * k:.1f},{150 + math.sin(a) * rad(a) * k:.1f}"
    out = []
    for k in (0.24, 0.5, 0.76):
        k += rng.uniform(-0.03, 0.03)
        ph = rng.uniform(0, math.tau)
        out.append("M" + " L".join(pt(math.tau * i / 40, k * (1 + 0.05 * math.sin(4 * math.tau * i / 40 + ph))) for i in range(40)) + " Z")
    rot, n = rng.uniform(0, math.tau), 13
    for i in range(n):
        a = rot + math.tau * (i + rng.uniform(-0.22, 0.22)) / n
        lo = rng.choice([0, 0.24, 0.24, 0.5])
        out.append("M" + " L".join(pt(a + 0.05 * math.sin(k * 5 + i), k) for k in [lo + (1 - lo) * j / 5 for j in range(6)]))
    return " ".join(out)


# ---------------- онлайн-торги: зал как на обычном аукционе, но ставят только живые игроки ----------------
# Пять залов в день вместо двадцати четырёх: все собираются вместе, а не по одному-двое.
MP_HALLS = (12, 15, 18, 20, 22)  # во сколько начинаются торги, по Москве
MP_PRIME = 20                  # в этом зале под покрывалом всегда легенда
MP_BIG_DAY = 5                 # суббота: в 20:00 — «Большие торги»
MP_BIG_LEGEND = "supra"        # …и под покрывалом именно она
LEGEND_CHANCE = 0.5            # шанс легенды в остальных залах
MP_LOTS = 5
MP_HIDDEN = MP_LOTS - 1        # последняя машина — «тёмная лошадка»: какая она, видно только после удара молотка
MP_TICKET = 250_000            # залог за билет: ничего не выиграл — деньги вернутся
MP_MIN_START = 1_000_000       # дешевле машин на торгах нет
MP_INTRO = 7.0                 # машина выезжает на подиум (секунды)
MP_OPEN = 20.0                 # ждём первую ставку: живым людям нужно время подумать
MP_COUNT = 10.0                # «раз… два… продано!» после последней ставки
MP_AFTER = 8.0                 # молоток, кулисы закрываются, за ними меняют машину
MP_REMIND = 15                 # за сколько минут до торгов бот пишет игрокам
MP_RULES = 3                   # по каким правилам собран каталог: старый, ещё не начатый — пересобираем

MP_CLASSES = [("Комфорт", 1_900_000, 3_000_000), ("Бизнес", 3_000_000, 5_500_000), ("Премиум", 5_500_000, 10_000_000),
              ("Люкс", 10_000_000, 20_000_000), ("Тёмная лошадка", 9_000_000, 19_000_000)]
MP_BIG_CLASSES = [("Бизнес", 3_000_000, 5_500_000), ("Премиум", 5_500_000, 10_000_000), ("Люкс", 10_000_000, 20_000_000),
                  ("Топ-лот", 20_000_000, 45_000_000), ("Тёмная лошадка", 9_000_000, 19_000_000)]

_JP = {"Toyota", "Nissan", "Honda", "Mazda", "Subaru", "Mitsubishi", "Lexus", "Acura", "Infiniti", "Suzuki"}
_DE = {"BMW", "Mercedes-Benz", "Mercedes-AMG", "Mercedes-Maybach", "Maybach", "Audi", "Porsche", "Volkswagen", "Brabus", "Opel"}
_US = {"Ford", "Chevrolet", "Dodge", "Cadillac", "Jeep", "Lincoln", "GMC", "Hummer", "Tesla", "Chrysler", "Shelby", "Plymouth",
       "RAM", "Lucid", "Saleen"}
_GB_IT = {"Aston Martin", "Bentley", "Rolls-Royce", "Jaguar", "Land Rover", "Lotus", "McLaren", "Mini", "TVR", "Noble", "Ferrari",
          "Lamborghini", "Maserati", "Alfa Romeo", "Lancia", "Fiat", "De Tomaso"}
_BOSS = {"BMW", "Mercedes-Benz", "Mercedes-AMG", "Mercedes-Maybach", "Maybach", "Audi", "Lexus", "Genesis", "Bentley", "Rolls-Royce",
         "Jaguar", "Volvo", "Cadillac", "Infiniti", "Aurus", "Hongqi", "Porsche", "Maserati", "Lincoln", "Tesla", "Lucid", "Polestar", "Acura"}

# Темы залов: какие машины едут на подиум. pick — подходит ли модель из каталога, k — от какой доли цены старт.
MP_THEMES = [
    {"key": "jdm", "icon": "🗾", "title": "Японский вечер", "sub": "JDM: правый руль, турбо и легенды дрифта",
     "pick": lambda t: t["brand"] in _JP},
    {"key": "nineties", "icon": "📼", "title": "Лихие 90-е", "sub": "Машины, на которых ездили в девяностых",
     "pick": lambda t: 1984 <= t["y1"] <= 1999 and t["y2"] <= 2006},
    {"key": "germans", "icon": "🥨", "title": "Немцы", "sub": "BMW, Mercedes, Audi и Porsche",
     "pick": lambda t: t["brand"] in _DE},
    {"key": "super", "icon": "🏁", "title": "Суперкары", "sub": "Только купе и спорткары",
     "pick": lambda t: t["body"] == "coupe"},
    {"key": "bank", "icon": "⚖️", "title": "Конфискат", "sub": "Изъято банками и таможней: старт ниже обычного",
     "pick": lambda t: True, "k": (0.42, 0.5), "sources": ["Конфискат", "Изъят банком за долги", "Таможенный конфискат"]},
    {"key": "suv", "icon": "🏔️", "title": "Внедорожники", "sub": "Рамные, большие и проходимые",
     "pick": lambda t: t["body"] in ("suv", "pickup")},
    {"key": "usa", "icon": "🦅", "title": "Американцы", "sub": "Большие моторы из-за океана",
     "pick": lambda t: t["brand"] in _US},
    {"key": "boss", "icon": "💼", "title": "Бизнес-класс", "sub": "Седаны, в которых ездят сзади",
     "pick": lambda t: t["body"] == "sedan" and t["brand"] in _BOSS},
    {"key": "gbit", "icon": "🏎️", "title": "Англия против Италии", "sub": "Bentley, Jaguar, Ferrari и другие",
     "pick": lambda t: t["brand"] in _GB_IT},
]
MP_BIG = {"key": "big", "icon": "👑", "title": "Большие торги", "sub": "Раз в неделю: самые дорогие машины и «Супра» под покрывалом",
          "pick": lambda t: True, "classes": MP_BIG_CLASSES}
MP_THEME_FROM = date(2026, 12, 28)


def mp_start(hour_key):
    return datetime.strptime(hour_key, "%Y%m%d%H").replace(tzinfo=MSK)


def mp_key(start):
    return start.strftime("%Y%m%d%H")


def mp_halls(now=None, n=5, back=0):
    """Ключи залов по порядку: back последних, которые уже начались, и n следующих."""
    now = (now or datetime.now(MSK)).astimezone(MSK)
    day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    every = [day + timedelta(days=d, hours=h) for d in range(-1 - back // len(MP_HALLS), 2 + n // len(MP_HALLS) + 1) for h in MP_HALLS]
    i = next(i for i, s in enumerate(every) if s > now)
    return [mp_key(s) for s in every[max(0, i - back):i + n]]


def mp_is_big(hour_key):
    s = mp_start(hour_key)
    return s.weekday() == MP_BIG_DAY and s.hour == MP_PRIME


def mp_is_prime(hour_key):
    """Легенда в этом зале обещана."""
    return mp_start(hour_key).hour == MP_PRIME


def mp_theme(hour_key):
    """Темы идут по кругу: девять тем на пять залов — у каждой каждый раз другое время."""
    if mp_is_big(hour_key):
        return MP_BIG
    s = mp_start(hour_key)
    i = MP_HALLS.index(s.hour) if s.hour in MP_HALLS else s.hour
    return MP_THEMES[((s.date() - MP_THEME_FROM).days * len(MP_HALLS) + i) % len(MP_THEMES)]


def mp_view(hour_key):
    """Зал для расписания: когда, какая тема и обещана ли легенда."""
    th, s = mp_theme(hour_key), mp_start(hour_key)
    return {"hour": hour_key, "label": s.strftime("%H:00"), "starts": s.isoformat(), "theme": th["key"], "icon": th["icon"],
            "title": th["title"], "sub": th["sub"], "prime": mp_is_prime(hour_key), "big": mp_is_big(hour_key)}


def _nice(v, step):
    return int(round(v / step) * step)


def mp_legend(hour_key, secret):
    """Какая легенда под покрывалом (или None). secret хранится в базе: по открытому коду игры это не посчитать."""
    if not AUCTION_LEGENDS:
        return None
    s = mp_start(hour_key)
    if mp_is_big(hour_key):
        return MP_BIG_LEGEND
    keys = [lg["key"] for lg in AUCTION_LEGENDS]
    if s.weekday() == MP_BIG_DAY:
        keys.remove(MP_BIG_LEGEND)                 # в субботу её черёд в 20:00
    random.Random(f"legends:{secret}:{s:%Y%m%d}").shuffle(keys)        # за день ни одна не повторится
    i = MP_HALLS.index(s.hour) if s.hour in MP_HALLS else s.hour
    if not mp_is_prime(hour_key) and random.Random(f"chance:{secret}:{hour_key}").random() >= LEGEND_CHANCE:
        return None
    return keys[i % len(keys)]


def mp_catalog(hour_key, secret, condition_factor, defects, make_listing, sources, catalog, again=None):
    """5 лотов зала по его теме, все от миллиона. Последний — под покрывалом: легенда или машина на 9–19 млн.
    Старт у него всегда считается от обычной машины, поэтому по цене не угадать, что там.
    again — {"legend", "start"} вчерашней обещанной легенды, которую никто не купил: сегодня она дешевле."""
    rng = random.Random(f"mp:{secret}:{hour_key}")
    theme, legend = mp_theme(hour_key), mp_legend(hour_key, secret)
    pool = [t for t in catalog if theme["pick"](t)]
    lots = []
    for i, (seg, lo, hi) in enumerate(theme.get("classes") or MP_CLASSES):
        fits = [t for t in pool if t["p2"] * 1.08 >= lo and t["p1"] * 0.75 <= hi] or pool
        best = None
        for _ in range(300):
            car = make_listing(condition_factor, ["Отличное", "Хорошее", "Среднее", "Уставшее"], [12, 40, 33, 15], rng, pool=fits)
            v = car["market_price"]
            if best is None or abs(v - (lo + hi) / 2) < abs(best["market_price"] - (lo + hi) / 2):
                best = car
            if lo <= v < hi:
                best = car
                break
        car, hidden = best, i == MP_HIDDEN
        value = _nice(car["market_price"], 5000)
        step = min([20_000, 25_000, 50_000, 100_000, 200_000, 250_000, 500_000, 1_000_000], key=lambda s: abs(s - value * 0.02))
        low, high = {"Отличное": (0, 1), "Хорошее": (0, 2), "Среднее": (1, 3), "Уставшее": (2, 4)}[car["condition"]]
        start = _nice(value * rng.uniform(*theme.get("k", (0.5, 0.62))), step)
        if hidden:
            step, start = 100_000, _nice(value * 0.5, 100_000)
        lots.append({
            "i": i, "segment": seg, "name": car["name"], "brand": car["brand"], "model": car["model"],
            "year": car["year"], "mileage": car["mileage"], "condition": car["condition"], "body": car["body"],
            "gearbox": car["gearbox"], "color": car["color"], "color_hex": car["color_hex"], "owners": car["owners"],
            "value": value, "step": step, "start": max(MP_MIN_START, start),
            "est": [_nice(value * 0.82, step), _nice(value * 1.02, step)], "source": rng.choice(theme.get("sources") or sources),
            "defects": rng.sample(list(defects), rng.randint(low, high)),
            "hidden": hidden, "legend": legend if hidden else None, "rules": MP_RULES,
        })
    if legend:
        top = lots[-1]
        lg, start = LEGEND_BY_KEY[legend], top["start"]
        if again and mp_is_prime(hour_key) and not mp_is_big(hour_key) and again["legend"] in LEGEND_BY_KEY:
            lg, start = LEGEND_BY_KEY[again["legend"]], max(MP_MIN_START, _nice(again["start"] * 0.7, 100_000))
        top.update({**legend_lot(lg), "start": start, "step": 100_000})
    return lots


def mp_public(lot, reveal=False, prime=False):
    """Что видят все. О последней машине до удара молотка не говорим ничего: ни года, ни кузова, ни цены."""
    if lot.get("hidden") and not reveal:
        return {"i": lot["i"], "segment": lot["segment"], "hidden": True, "name": "Тёмная лошадка", "brand": "", "model": "",
                "year": None, "mileage": None, "condition": None, "body": None, "gearbox": None, "color": None, "color_hex": None,
                "owners": None, "start": lot["start"], "step": mp_step(lot), "est": None,
                "source": "Что за машина — узнаешь после удара молотка", "legend": bool(prime)}
    out = {k: v for k, v in lot.items() if k not in ("defects", "value", "rules")}
    out["was_hidden"] = bool(lot.get("hidden"))
    out["hidden"] = False
    out["legend"] = bool(lot.get("legend"))
    return out


def mp_new_state():
    st = {"lots": [{"i": i, "status": "wait", "open": None, "price": None, "leader": None, "bids": [],
                    "deadline": None, "result": None} for i in range(MP_LOTS)]}
    st["lots"][0]["open"] = MP_INTRO
    return st


def mp_current(st):
    return next((ls for ls in st["lots"] if ls["status"] not in ("sold", "unsold")), None)


def mp_step(lot, price=None):
    """Шаг ставки. У «тёмной лошадки» он растёт вместе с ценой и не выдаёт, сколько стоит машина под покрывалом."""
    if not lot.get("hidden"):
        return lot["step"]
    p = price or lot["start"]
    return 250_000 if p < 10_000_000 else 500_000 if p < 20_000_000 else 1_000_000 if p < 50_000_000 else 2_500_000


def mp_next_price(ls, lot, jump=1):
    j, step = max(1, min(5, int(jump))), mp_step(lot, ls["price"])
    return lot["start"] + step * (j - 1) if ls["price"] is None else ls["price"] + step * j


def mp_until(st):
    """До какой секунды торгов в зале ничего не поменяется само: выезд машины, начало ставок, удар молотка."""
    ls = mp_current(st)
    if ls is None or ls["open"] is None:
        return float("inf")
    return ls["open"] - MP_INTRO if ls["status"] == "wait" else ls["open"] if ls["status"] == "intro" else ls["deadline"]


def mp_advance(st, t, on_close=None):
    """Прокрутить торги до момента t (секунды от начала часа). on_close(ls) закрывает лот (продан / снят).
    Без on_close — только проверка: вернёт "due", если какой-то лот пора закрыть (это делают под блокировкой)."""
    closed = False
    for ls in st["lots"]:
        if ls["status"] in ("sold", "unsold"):
            continue
        if ls["open"] is None:
            break
        if t < ls["open"]:
            ls["status"] = "intro" if t >= ls["open"] - MP_INTRO else "wait"
            break
        if ls["status"] in ("wait", "intro"):
            ls["status"] = "live"
            ls["deadline"] = ls["open"] + MP_OPEN
        if ls["deadline"] > t:
            break
        if on_close is None:
            return "due"
        on_close(ls)
        closed = True
        if ls["i"] + 1 < len(st["lots"]):
            st["lots"][ls["i"] + 1]["open"] = ls["deadline"] + MP_AFTER + MP_INTRO
    return closed


def mp_bid(st, t, pid, price):
    ls = mp_current(st)
    ls["price"] = price
    ls["leader"] = pid
    ls["bids"].append([round(t, 2), pid, price])
    ls["deadline"] = t + MP_COUNT


# ---------------- сложные достижения ----------------
HARD_ACHIEVEMENTS = [
    {"id": "h_sell200", "icon": "🚚", "title": "Продай 200 машин", "key": "sell", "goal": 200, "xp": 3000, "money": 1_000_000, "tier": 2},
    {"id": "h_repair1000", "icon": "🛠️", "title": "Замени 1000 деталей", "key": "repair", "goal": 1000, "xp": 3000, "money": 1_000_000, "tier": 2},
    {"id": "h_deal10m", "icon": "💥", "title": "Заработай 10 млн на одной сделке", "key": "best_profit", "goal": 10_000_000, "xp": 4000, "money": 0, "tier": 2},
    {"id": "h_profit100m", "icon": "💰", "title": "Заработай 100 000 000 ₽ прибыли", "key": "profit", "goal": 100_000_000, "xp": 6000, "money": 5_000_000, "tier": 2},
    {"id": "h_districts5", "icon": "🏳️", "title": "Держи с командой 3 района сразу", "sub": "Война районов: свой район и два чужих", "key": "@districts", "goal": 3, "xp": 5000, "money": 2_000_000, "tier": 2},
    {"id": "h_penthouse", "icon": "🌆", "title": "Живи в пентхаусе", "sub": "Шесть ступеней жилья: от общаги до пентхауса", "key": "@house", "goal": 5, "xp": 4000, "money": 0, "tier": 2},
    {"id": "h_plate", "icon": "🔢", "title": "Получи легендарный номер", "sub": "Номер вида А001АА: обычный → красивый → зеркальный → блатной → легендарный", "key": "@plate", "goal": 4, "xp": 3000, "money": 0, "tier": 2},
    {"id": "h_sell1000", "icon": "🏭", "title": "Продай 1000 машин", "key": "sell", "goal": 1000, "xp": 20000, "money": 10_000_000, "tier": 3},
    {"id": "h_profit1b", "icon": "🏦", "title": "Заработай 1 000 000 000 ₽ прибыли", "key": "profit", "goal": 1_000_000_000, "xp": 30000, "money": 0, "tier": 3},
    {"id": "h_balance500m", "icon": "🪙", "title": "Накопи 500 000 000 ₽ на счету", "key": "@balance", "goal": 500_000_000, "xp": 20000, "money": 0, "tier": 3},
    {"id": "h_city", "icon": "👑", "title": "Хозяева города: все районы у твоей команды", "sub": "Удержать все открытые районы города к концу сезона", "key": "@city_full", "goal": 1, "xp": 25000, "money": 10_000_000, "tier": 3},
    {"id": "h_season", "icon": "🥇", "title": "Стань «Топ перекуп города» по итогам сезона", "sub": "1-е место в своём городе в конце сезона", "key": "season_wins", "goal": 1, "xp": 15000, "money": 0, "tier": 3},
    {"id": "h_museum", "icon": "🏛️", "title": "Собери все 10 легенд музея", "sub": "Титул «Легенда рынка»", "key": "@museum", "goal": 10, "xp": 50000, "money": 0, "tier": 3},
]
TIER_POINTS = {1: 1, 2: 5, 3: 25}
