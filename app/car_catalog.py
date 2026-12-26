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


# Что по названию не угадать: в игре от кузова зависит 3D-модель, фото и фильтр рынка.
_FIX = {
    "suv": """Toyota C-HR; Volkswagen Teramont; Nissan Pathfinder R51; Ford Kuga; Ford Edge; Honda Vezel / HR-V; Honda Pilot; Hyundai Ioniq 5;
        Kia EV6; Kia Soul (1-е поколение); Kia Soul 3; Lada 4x4 Урбан; Mitsubishi ASX; Renault Kaptur; Renault Arkana; Dodge Durango; Cadillac XT5;
        Skoda Yeti; Skoda Karoq; Opel Antara; Subaru XV; Peugeot 3008; Москвич 3; Aurus Komendant; Mercedes-Maybach EQS SUV;
        Mercedes-Maybach G 650 Landaulet; Brabus G 900 Rocket; Ford Bronco Raptor; Lotus Eletre; Ferrari Purosangue; Aston Martin DBX;
        Aston Martin DBX707; Lamborghini LM002; Citroen C5 Aircross; Ё-мобиль Прототип; Suzuki SX4; Mini Countryman""",
    "hatch": """BMW M135i; Mercedes-Benz B-Class; Toyota Auris; Nissan Tiida; Nissan Cube; Ford Fiesta Mk5; Ford Fiesta Mk6; Ford Fusion;
        Ford Escort RS Cosworth; Ford Sierra RS500 Cosworth; Chevrolet Spark; Hyundai Getz; Hyundai i20; Kia Venga; Mitsubishi Colt; Mazda Demio;
        Renault Megane 3; Renault Megane RS; Renault 5 Turbo; Opel Kadett E; Opel Corsa D; Seat Leon; Dodge Caliber; Lancia Delta HF Integrale Evoluzione;
        Peugeot 207; Peugeot 206; Peugeot 307; Peugeot 308; Citroen C4; Москвич 2141; ИЖ 2126 «Ода»; ЗАЗ Таврия; ВАЗ 2112;
        Ford Sierra; Lada Гранта лифтбек; Volkswagen Scirocco""",
    "wagon": """Audi RS 6; Audi RS 6 GT; Lada Ларгус; Lada Ларгус (новый); Lada Веста SW Cross; Lada Гранта Кросс; Toyota Corolla Fielder;
        Nissan Wingroad; Subaru Outback; Volvo XC70; ВАЗ 2104; ВАЗ 2111""",
    "van": """Ford C-Max; Opel Meriva; Renault Scenic 2; Chevrolet Orlando; Mazda Premacy; Hyundai Matrix; Aurus Arsenal; Москвич 2715; ИЖ 2715 «Каблук»""",
    "pickup": """Tesla Cybertruck; Tesla Cybertruck Cyberbeast; GMC Hummer EV; Mercedes-Benz Unimog U5023""",
    "coupe": """BMW M3 E46; BMW M3 E92; BMW M3 E36; BMW M3 E30; BMW M2 F87; BMW M2 G87; BMW 4 серии; BMW i8; Mercedes-Benz SLS AMG;
        Mercedes-Benz 300 SLR «Uhlenhaut»; Audi A5; Toyota Corolla Levin AE86; Porsche 928; Porsche 944 (классика); Porsche 550 Spyder;
        Honda Integra Type R DC2; Lexus LC 500; Rolls-Royce Spectre; Rolls-Royce Corniche; Rolls-Royce Boat Tail; Rolls-Royce Sweptail;
        Rolls-Royce La Rose Noire Droptail; Bentley Continental R (1991); Bentley Azure; Bentley Bacalar; Bentley Batur; Bentley Mulliner Blower;
        Jaguar F-Type; Jaguar F-Type SVR; Maserati GranCabrio; Alfa Romeo 4C; Tesla Roadster (2008); Maybach Exelero; Yangwang U9; Polestar 1; Subaru Impreza 22B STi""",
    "sedan": """Aston Martin Rapide; Mercedes-Benz CLS; Mercedes-AMG CLS 53; Mercedes-AMG GT 63 4-door; BMW M8 Competition Gran Coupe;
        ЗАЗ 968 «Запорожец»; ЗАЗ 965 «Запорожец»; Hongqi H9; Audi RS e-tron GT; Volkswagen Bora; Aston Martin Lagonda Taraf""",
}
BODY_FIX = {name.strip(): kind for kind, names in _FIX.items() for name in names.replace("\n", " ").split(";")}


def body_of(brand, model):
    name = f"{brand} {model}"
    if name in BODY_FIX:
        return BODY_FIX[name]
    s = f"{name} ".lower()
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
