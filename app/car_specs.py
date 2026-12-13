"""Технические характеристики моделей: мощность, двигатель, привод, разгон, скорость, расход.

Для известных моделей — реальные цифры (таблица KNOWN), для остальных — правдоподобная
оценка по классу машины (цене новой), кузову и марке. Значения стабильны для модели.
"""
import math
import random
import re
from datetime import datetime

# шаблон (регулярка по «марка модель») → (объём л, л.с., топливо, привод, цилиндры)
KNOWN = [
    (r"bmw m5 e34", (3.8, 340, "Бензин", "задний", 6)),
    (r"bmw m5 e39", (4.9, 400, "Бензин", "задний", 8)),
    (r"bmw m5 e60", (5.0, 507, "Бензин", "задний", 10)),
    (r"bmw m5 f10", (4.4, 560, "Бензин", "задний", 8)),
    (r"bmw m5 f90", (4.4, 625, "Бензин", "полный", 8)),
    (r"bmw m3 e30", (2.3, 215, "Бензин", "задний", 4)),
    (r"bmw m3 e36", (3.2, 321, "Бензин", "задний", 6)),
    (r"bmw m3 e46", (3.2, 343, "Бензин", "задний", 6)),
    (r"bmw m3 e9[02]", (4.0, 420, "Бензин", "задний", 8)),
    (r"bmw m3 f80|bmw m4 f82", (3.0, 431, "Бензин", "задний", 6)),
    (r"bmw m3 g80|bmw m4 g82", (3.0, 510, "Бензин", "полный", 6)),
    (r"bmw m8", (4.4, 625, "Бензин", "полный", 8)),
    (r"bmw x5 m|bmw x6 m", (4.4, 625, "Бензин", "полный", 8)),
    (r"bmw xm", (4.4, 653, "Гибрид", "полный", 8)),
    (r"g 63|g63", (4.0, 585, "Бензин", "полный", 8)),
    (r"amg gt", (4.0, 530, "Бензин", "задний", 8)),
    (r"sls amg", (6.2, 571, "Бензин", "задний", 8)),
    (r"e 63|e63", (4.0, 612, "Бензин", "полный", 8)),
    (r"c 63|c63", (4.0, 510, "Бензин", "задний", 8)),
    (r"s 63|s63", (4.0, 612, "Бензин", "полный", 8)),
    (r"ferrari f40", (2.9, 478, "Бензин", "задний", 8)),
    (r"ferrari f430", (4.3, 490, "Бензин", "задний", 8)),
    (r"ferrari 458", (4.5, 570, "Бензин", "задний", 8)),
    (r"ferrari 488", (3.9, 670, "Бензин", "задний", 8)),
    (r"ferrari f8", (3.9, 720, "Бензин", "задний", 8)),
    (r"ferrari 296", (3.0, 830, "Гибрид", "задний", 6)),
    (r"ferrari california", (4.3, 460, "Бензин", "задний", 8)),
    (r"ferrari roma", (3.9, 620, "Бензин", "задний", 8)),
    (r"ferrari portofino", (3.9, 620, "Бензин", "задний", 8)),
    (r"ferrari 812", (6.5, 800, "Бензин", "задний", 12)),
    (r"ferrari sf90", (4.0, 1000, "Гибрид", "полный", 8)),
    (r"ferrari purosangue", (6.5, 725, "Бензин", "полный", 12)),
    (r"ferrari testarossa", (4.9, 390, "Бензин", "задний", 12)),
    (r"lamborghini huracan", (5.2, 610, "Бензин", "полный", 10)),
    (r"lamborghini aventador", (6.5, 740, "Бензин", "полный", 12)),
    (r"lamborghini urus", (4.0, 650, "Бензин", "полный", 8)),
    (r"lamborghini gallardo", (5.0, 520, "Бензин", "полный", 10)),
    (r"lamborghini murci", (6.5, 640, "Бензин", "полный", 12)),
    (r"lamborghini revuelto", (6.5, 1015, "Гибрид", "полный", 12)),
    (r"lamborghini countach", (5.2, 455, "Бензин", "задний", 12)),
    (r"mclaren", (4.0, 720, "Бензин", "задний", 8)),
    (r"bugatti chiron", (8.0, 1500, "Бензин", "полный", 16)),
    (r"bugatti veyron", (8.0, 1001, "Бензин", "полный", 16)),
    (r"porsche 911 turbo", (3.8, 650, "Бензин", "полный", 6)),
    (r"porsche 911", (3.0, 385, "Бензин", "задний", 6)),
    (r"porsche taycan", (0, 571, "Электро", "полный", 0)),
    (r"nissan gt-r", (3.8, 570, "Бензин", "полный", 6)),
    (r"skyline", (2.6, 280, "Бензин", "полный", 6)),
    (r"supra", (3.0, 340, "Бензин", "задний", 6)),
    (r"lancer evolution|evo ", (2.0, 280, "Бензин", "полный", 4)),
    (r"impreza wrx sti|wrx sti", (2.5, 300, "Бензин", "полный", 4)),
    (r"civic type r", (2.0, 320, "Бензин", "передний", 4)),
    (r"audi rs ?6", (4.0, 600, "Бензин", "полный", 8)),
    (r"audi rs ?7", (4.0, 600, "Бензин", "полный", 8)),
    (r"audi rs ?3", (2.5, 400, "Бензин", "полный", 5)),
    (r"audi r8", (5.2, 610, "Бензин", "полный", 10)),
    (r"rs q8", (4.0, 600, "Бензин", "полный", 8)),
    (r"tesla model s", (0, 670, "Электро", "полный", 0)),
    (r"tesla model 3", (0, 350, "Электро", "полный", 0)),
    (r"tesla model x", (0, 670, "Электро", "полный", 0)),
    (r"tesla model y", (0, 384, "Электро", "полный", 0)),
    (r"tesla cybertruck", (0, 600, "Электро", "полный", 0)),
    (r"camry", (2.5, 200, "Бензин", "передний", 4)),
    (r"golf r\b", (2.0, 300, "Бензин", "полный", 4)),
    (r"golf gti", (2.0, 230, "Бензин", "передний", 4)),
    (r"octavia rs", (2.0, 230, "Бензин", "передний", 4)),
    (r"land cruiser 300", (3.5, 415, "Бензин", "полный", 6)),
    (r"land cruiser 200", (4.6, 309, "Бензин", "полный", 8)),
    (r"land cruiser prado|prado", (2.7, 163, "Бензин", "полный", 4)),
    (r"mustang", (5.0, 450, "Бензин", "задний", 8)),
    (r"challenger|charger", (5.7, 375, "Бензин", "задний", 8)),
    (r"camaro", (6.2, 455, "Бензин", "задний", 8)),
    (r"corvette", (6.2, 495, "Бензин", "задний", 8)),
    (r"escalade", (6.2, 420, "Бензин", "полный", 8)),
    (r"tahoe", (5.3, 355, "Бензин", "полный", 8)),
    (r"cullinan", (6.75, 571, "Бензин", "полный", 12)),
    (r"rolls-royce", (6.75, 571, "Бензин", "задний", 12)),
    (r"bentley", (6.0, 635, "Бензин", "полный", 12)),
    (r"aurus", (4.4, 598, "Гибрид", "полный", 8)),
    (r"2101|2102|2103|2106", (1.5, 72, "Бензин", "задний", 4)),
    (r"2104|2105|2107", (1.5, 72, "Бензин", "задний", 4)),
    (r"2108|2109|21099|2113|2114|2115", (1.5, 77, "Бензин", "передний", 4)),
    (r"2110|2111|2112|приора|priora", (1.6, 98, "Бензин", "передний", 4)),
    (r"калина|kalina|granta|гранта", (1.6, 90, "Бензин", "передний", 4)),
    (r"vesta|веста", (1.6, 106, "Бензин", "передний", 4)),
    (r"niva|нива|2121", (1.7, 83, "Бензин", "полный", 4)),
    (r"ока|1111", (0.75, 33, "Бензин", "передний", 2)),
    (r"запорожец|965|968", (1.2, 41, "Бензин", "задний", 4)),
    (r"волга|volga|\b24\b|3110|31105", (2.4, 100, "Бензин", "задний", 4)),
    (r"чайка", (5.5, 220, "Бензин", "задний", 8)),
    (r"уаз|патриот|хантер|буханка", (2.7, 135, "Бензин", "полный", 4)),
    (r"москвич 412|москвич 2140|412|2140", (1.5, 75, "Бензин", "задний", 4)),
    (r"москвич 3", (1.5, 113, "Бензин", "передний", 4)),
    (r"зил", (6.0, 150, "Бензин", "задний", 8)),
]

ELECTRIC = r"tesla|leaf|e-tron|\bi3\b|\bix\b|\bi4\b|\bi7\b|eqs|eqe|eqc|taycan|zoe|ioniq 5|ioniq 6|ev6|polestar|model "
PERF = r"\bm[2-8]\b|\bamg\b|\brs ?\d|\bsvr\b|trackhawk|hellcat|srt|shelby|\bgt3\b|\bgts\b|turbo s|\bsti\b|type r|nismo|\bv8\b|\bv12\b"
RUSSIAN = {"ВАЗ", "Lada", "ГАЗ", "УАЗ", "Москвич", "ЗАЗ", "ЗИЛ"}
BRAND_K = {"Porsche": 1.15, "Ferrari": 1.2, "Lamborghini": 1.25, "McLaren": 1.25, "Aston Martin": 1.15,
           "Mercedes-AMG": 1.3, "Bentley": 1.1, "Rolls-Royce": 1.05, "Maserati": 1.1, "Lotus": 1.0,
           "Dodge": 1.15, "Chevrolet": 1.0, "Hummer": 1.1}
REAR = {"BMW", "Mercedes-Benz", "Mercedes-AMG", "Lexus", "Infiniti", "Genesis", "Jaguar", "Aston Martin",
        "Rolls-Royce", "Ferrari", "Lamborghini", "McLaren", "Porsche", "Dodge", "Chrysler", "Cadillac", "Lotus"}


def _base_hp(t):
    """Оценка мощности по цене новой машины: подержанную цену «возвращаем» к новой."""
    this_year = datetime.now().year
    age = max(0, this_year - min(t["y2"], this_year))
    premium = t["brand"] in REAR or t["brand"] in BRAND_K or t["brand"] in ("Audi", "Land Rover", "Volvo")
    keep = 0.94 if t["brand"] in RUSSIAN else 0.88 if premium else 0.93
    new_price = max(150_000, t["p2"] / (keep ** min(age, 15)))
    hp = 45 * (new_price / 1e5) ** 0.4
    if not premium and t["brand"] not in RUSSIAN:
        hp *= 0.82  # массовые марки в РФ стоят дороже своей мощности
    return hp * BRAND_K.get(t["brand"], 1.0)


def specs(t, gearbox=None):
    """t — запись каталога (brand, model, y1, y2, p1, p2, body)."""
    key = f"{t['brand']} {t['model']}".lower()
    rng = random.Random(f"spec:{key}")
    body = t.get("body") or "sedan"
    known = next((v for rx, v in KNOWN if re.search(rx, key)), None)
    if known:
        vol, hp, fuel, drive, cyl = known
    else:
        hp = _base_hp(t)
        if re.search(PERF, key):
            hp = max(hp * 1.7, 420)
        hp = int(round(hp * rng.uniform(0.93, 1.07) / 5) * 5)
        hp = max(60, min(hp, 1100))
        fuel = "Электро" if re.search(ELECTRIC, key) else (
            "Дизель" if body in ("suv", "pickup", "van") and rng.random() < 0.3 else "Бензин")
        if fuel == "Электро":
            vol, cyl = 0, 0
        else:
            vol = (1.2 if hp < 80 else 1.6 if hp < 135 else 2.0 if hp < 190 else
                   2.5 if hp < 240 else 3.0 if hp < 340 else 4.0 if hp < 470 else 4.4 if hp < 600 else 5.2 if hp < 700 else 6.5)
            if fuel == "Дизель":
                vol = max(vol, 2.0)
                hp = int(round(hp * 0.9 / 5) * 5)
            cyl = 4 if vol <= 2.5 else 6 if vol <= 3.5 else 8 if vol <= 5.0 else 10 if vol < 6 else 12
        if body in ("suv", "pickup"):
            drive = "полный" if rng.random() < (0.95 if t["brand"] in REAR else 0.8) else "передний"
        elif t["brand"] in REAR:
            drive = "задний" if hp < 400 or rng.random() < 0.5 else "полный"
        elif t["brand"] in ("Subaru", "Audi") and rng.random() < 0.7:
            drive = "полный"
        else:
            drive = "передний"
    heavy = 1.18 if body in ("suv", "van", "pickup") else 1.0
    accel = 10.8 * (130 / max(hp, 30)) ** 0.62 * heavy
    if fuel == "Электро":
        accel *= 0.8
    if drive == "полный" and hp > 400:
        accel *= 0.9
    accel = round(max(2.3, min(accel, 25.0)), 1)
    top = int(min(350, max(120, 140 + hp * 0.32 - (15 if heavy > 1 else 0))) // 5 * 5)
    if hp > 300 and top < 250 and t["brand"] not in RUSSIAN:
        top = 250
    if t["brand"] in ("BMW", "Mercedes-Benz", "Audi", "Volkswagen", "Mercedes-AMG") and top > 250 and hp < 600:
        top = 250  # электронный ограничитель
    if fuel == "Электро":
        top = min(top, 260)
        consumption = f"{round(rng.uniform(15, 22), 1)} кВт·ч/100 км".replace(".", ",")
    else:
        lit = vol * 2.6 + 3.0 + (2.0 if heavy > 1 else 0) - (1.2 if fuel == "Дизель" else 0)
        consumption = f"{round(lit, 1)} л/100 км".replace(".", ",")
    engine = ("Электро" if fuel == "Электро" else f"{str(round(vol, 1)).replace('.', ',')} л / {hp} л.с. / {fuel}")
    out = {
        "engine": engine, "hp": hp, "fuel": fuel, "drive": drive,
        "accel": str(accel).replace(".", ",") + " с", "top_speed": f"{top} км/ч",
        "consumption": consumption,
    }
    if fuel == "Электро":
        out["engine"] = f"Электро / {hp} л.с."
    if cyl:
        out["cylinders"] = cyl
    if gearbox:
        out["gearbox"] = gearbox
    return out


def for_car(catalog, brand, model, gearbox=None):
    t = next((x for x in catalog if x["brand"] == brand and x["model"] == model), None)
    if not t:
        return None
    return specs(t, gearbox)
