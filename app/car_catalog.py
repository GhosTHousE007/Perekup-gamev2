"""Каталог моделей авторынка и генерация объявлений ИИ-продавцов."""
import os
import re
import random
from datetime import datetime

_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "cars.txt")


def _load():
    items = []
    with open(_PATH, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            brand, model, y1, y2, p1, p2 = line.split("|")
            items.append({
                "brand": brand, "model": model,
                "y1": int(y1), "y2": int(y2),
                "p1": int(p1) * 1000, "p2": int(p2) * 1000,
            })
    return items


CATALOG = _load()

_VAN = r"staria|carnival|pacifica|sprinter|соболь|газель|odyssey|stepwgn|delica|touran|caddy|berlingo|zafira|\blm\b|"
_VAN += r"буханка|alphard|multivan|caravelle|v-class|vito|estima|sienna"
_PICKUP = r"ranger|raptor|\btrx\b|профи|каблук|hilux|amarok|l200|navara|dodge ram|f-150|tundra|silverado"
_COUPE = (r"pagani|koenigsegg|rimac|valkyrie|gordon murray|hennessey|ssc|zenvo|czinger|de tomaso|spyker|pininfarina|"
          r"shelby|cobra|gt40|stratos|037|205 t16|rs200|ariel|caterham|ktm|alpine|morgan|tvr|noble|saleen|vector|"
          r"2000gt|\blfa\b|e-type|xj220|d-type|xkss|evija|esprit|mc12|bora|33 stradale|8c|miura|reventon|veneno|sian|"
          r"centenario|sesto|jalpa|\bf1\b|speedtail|elva|sabre|\bw1\b|mp4|gto|dino|monza|fxx|\bone\b|959|356|917|"
          r"skyline|r390|cosmo|z8|1m coupe|m1 \(|507|csl|quattro s1|cuda|superbird|charger \(|ssk|540k|duesenberg|"
          r"speed six|330 p4|dbr1|db4|db5|db12|vanquish|one-77|vulcan|victor|valour|marussia|gt350|x-bow|"
          r"ferrari|lamborghini(?!.*urus)|mclaren|bugatti|911|718|918|carrera|supra|gt86|skyline|rx-7|nsx|"
          r"corvette|mustang|camaro|challenger|aston|lotus|gt-r|350z|370z|z4|m4|r8|slk|sl |amg gt|huracan|"
          r"aventador|viper|\btt\b|f40|f50|enzo|sf90|cayman|boxster|countach|diablo|murci|gallardo|revuelto|"
          r"rx-8|silvia|s2000|miata|mx-5|celica|eclipse|3000gt|ford gt|gtc4|599|360 |430|458|488|812|roma|"
          r"portofino|testarossa|12cilindri|purosangue|chiron|veyron|senna|720|765|artura|elise|exige|emira|"
          r"evora|vantage|db9|db11|dbs|granturismo|mc20|scirocco|brz|купе|coupe|6 серии|8 серии|m6|m8|"
          r"continental gt|wraith|dawn|cl-class|cls|clk|sc ")
_SUV = (r"tank|haval|tiggo|coolray|monjaro|atlas|exeed|omoda|cs35|uni-k|kona|corolla cross|venza|harrier|bronto|"
        r"тигр|bmw ix\b|unimog|bronco|trackhawk|hummer ev|grecale|eletre|li auto|voyah|\bh9\b|e-hs9|\bu8\b|lm002|"
        r"\bh1\b|\bh3\b|srx|compass|xc70|qx50|cruiser|prado|\bx[3-7]\b|\bxm\b|\bq[2-8]\b|rs q8|e-tron|\bgl|\bml|g-class|g 63|gle|gls|glc|gla|glk|cayenne|"
        r"macan|\burus|\brx\b|rx 3|\bnx|\blx|\bgx|range|defender|discovery|niva|нива|уаз|патриот|хантер|tahoe|"
        r"escalade|wagoneer|wrangler|cherokee|touareg|tiguan|sportage|tucson|santa|sorento|cr-v|rav4|x-trail|"
        r"qashqai|pajero|outlander|forester|duster|patrol|murano|highlander|\bgv|bentayga|cullinan|hummer|"
        r"yukon|kyron|rexton|\bxc|kodiaq|explorer|model x|model y|creta|ix35|captiva|trailblazer|vitara|jimny|"
        r"cx-|\bqx|\bfx|mdx|levante|stelvio|f-pace|e-pace|navigator|terrano|juke|seltos|mohave|palisade|"
        r"ecosport|ateca|\bx1\b|xray|largus|4runner|sequoia|land cruiser|evoque|velar|cayenne|tahoe|"
        r"suburban|grand vitara|lc |actyon|аурус комендант|комендант|outback")
_HATCH = (r"golf|\bmini|ока|1111|2108|2109|2113|2114|matiz|jazz|\bfit|yaris|vitz|march|micra|picanto|swift|"
          r"aveo|i30|ceed|astra|focus|clio|sandero|208|\bc3|punto|fiat 500|ibiza|fabia|ix20|note|запорожец|"
          r"965|968|калина|kalina|\b2104|polo gti|a3|1 серии|a-class|leaf|prius|insight|civic type")
_WAGON = r"avant|touring|универсал|wagon|estate|2102|v60|v90|levorg|largus"


def body_of(brand, model):
    s = f"{brand} {model} ".lower()
    for kind, rx in (("van", _VAN), ("pickup", _PICKUP), ("coupe", _COUPE), ("suv", _SUV),
                     ("hatch", _HATCH), ("wagon", _WAGON)):
        if re.search(rx, s):
            return kind
    return "sedan"


for _t in CATALOG:
    _t["body"] = body_of(_t["brand"], _t["model"])

COLORS = [
    ("Белый", "#e9ecef"), ("Чёрный", "#26282d"), ("Серебристый", "#aab2bd"), ("Серый", "#6f7782"),
    ("Синий", "#2f5fb3"), ("Красный", "#c43a31"), ("Зелёный", "#2e7d4f"), ("Бежевый", "#cdb48f"),
    ("Вишнёвый", "#6e1d2a"), ("Жёлтый", "#e5b622"), ("Оранжевый", "#e8742a"), ("Голубой", "#5aa6d6"),
]
COLOR_WEIGHTS = [20, 22, 16, 14, 8, 6, 3, 3, 3, 1.5, 1.5, 2]

CITIES = ["Москва", "Москва", "Москва", "Химки", "Подольск", "Балашиха", "Мытищи", "Люберцы",
          "Королёв", "Одинцово", "Зеленоград", "Красногорск", "Домодедово", "Пушкино", "Реутов"]

SEGMENTS = {
    "s1": (0, 300_000), "s2": (300_000, 1_000_000), "s3": (1_000_000, 3_000_000),
    "s4": (3_000_000, 10_000_000), "s5": (10_000_000, 50_000_000), "s6": (50_000_000, 100_000_000),
    "s7": (100_000_000, 300_000_000), "s8": (300_000_000, 10**13),
}


def _weight(t):
    # Доли на рынке ~800 машин: вёдра ~14%, бюджет ~25%, средний ~22%, премиум ~17%, люкс ~12%,
    # суперкары, гиперкары и шедевры — по ~3–4% (по 25–30 машин каждого, а не по 2–3).
    p = t["p2"]
    if p <= 1_000_000:
        return 6.0
    if p <= 3_000_000:
        return 4.6
    if p <= 10_000_000:
        return 3.4
    if p <= 50_000_000:
        return 2.1
    if p <= 100_000_000:
        return 3.0
    if p <= 300_000_000:
        return 2.6
    return 1.9


_WEIGHTS = [_weight(t) for t in CATALOG]


# «Вёдра» для старта с нуля: самые дешёвые машины (от 30–60 тыс.).
CHEAP = [t for t in CATALOG if t["p1"] <= 60_000]


def pick_template(rng=random, brands=None, pool=None):
    if pool:
        return rng.choices(pool, weights=[_weight(t) * (brands.get(t["brand"], 1.0) if brands else 1.0) for t in pool])[0]
    if not brands:
        return rng.choices(CATALOG, weights=_WEIGHTS)[0]
    return rng.choices(CATALOG, weights=[w * brands.get(t["brand"], 1.0) for t, w in zip(CATALOG, _WEIGHTS)])[0]


def round_to(value, step):
    return int(round(value / step) * step)


def make_listing(condition_factor, conditions, condition_weights, rng=random, brands=None, pool=None):
    """Возвращает словарь с полями новой машины (без описания и дефектов). brands — местные предпочтения марок."""
    t = pick_template(rng, brands, pool)
    this_year = datetime.now().year
    y2 = min(t["y2"], this_year)
    year = rng.randint(t["y1"], max(t["y1"], y2))
    share = (year - t["y1"]) / max(1, t["y2"] - t["y1"])
    market = t["p1"] + (t["p2"] - t["p1"]) * share

    condition = rng.choices(conditions, weights=condition_weights)[0]
    cf = condition_factor[condition]
    market_cond = market * cf
    price = max(t["p1"] * 0.85, market_cond * rng.uniform(0.93, 1.07))
    step = 5000 if price < 1_000_000 else 10000 if price < 5_000_000 else 50000
    price = max(5000, round_to(price, step))
    min_price = max(5000, round_to(price * rng.uniform(0.80, 0.88), 5000))

    exotic = t["p2"] >= 15_000_000
    age = max(1, this_year - year)
    per_year = rng.uniform(1500, 5000) if exotic else rng.uniform(10_000, 24_000)
    mileage = max(2000 if exotic else 15_000, round_to(age * per_year, 1000))
    # Старые машины не накатывают бесконечно: потолок 260–450 тыс. км.
    mileage = min(mileage, round_to(rng.uniform(260_000, 450_000), 1000))

    if exotic or (year > 2012 and rng.random() < 0.8) or t["p2"] >= 5_000_000:
        gearbox = "Автомат"
    else:
        gearbox = rng.choice(["Механика", "Автомат"] if year > 2000 else ["Механика", "Механика", "Автомат"])

    color, color_hex = rng.choices(COLORS, weights=COLOR_WEIGHTS)[0]

    tag = ""
    if price < market_cond * 0.96:
        tag = "deal"
    elif condition == "Уставшее" and rng.random() < 0.5:
        tag = "urgent"
    elif rng.random() < 0.08:
        tag = "haggle"

    return {
        "brand": t["brand"], "model": t["model"], "name": f"{t['brand']} {t['model']}",
        "year": year, "mileage": mileage, "condition": condition,
        "price": price, "min_price": min_price, "market_price": round_to(market_cond, 1000),
        "body": t["body"], "gearbox": gearbox, "color": color, "color_hex": color_hex,
        "city": rng.choice(CITIES), "owners": max(1, min(7, round(age / rng.uniform(3, 7)))),
        "photos": rng.randint(3, 14), "tag": tag,
    }


def brands():
    seen = []
    for t in CATALOG:
        if t["brand"] not in seen:
            seen.append(t["brand"])
    return seen
