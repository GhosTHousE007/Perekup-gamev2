"""Кузов и ЛКП: мелкие дефекты по деталям, износ в процентах, варианты ремонта и расходники малярки.

Дефекты кузова считаются от id машины и её состояния — одинаково при каждом заходе, без хранения.
Хранится только сделанная работа: cars.body_work = {panel: {a: действие, q: качество, g: прибавка, t: толщина}}.
"""
import json
import random

# ключ: (название, вес детали в цене, вид детали)
PANELS = {
    "hood": ("Капот", .08, "hood"),
    "roof": ("Крыша", .07, "roof"),
    "trunk": ("Крышка багажника", .06, "trunk"),
    "fbumper": ("Передний бампер", .05, "bumper"),
    "rbumper": ("Задний бампер", .045, "bumper"),
    "fl_fender": ("Переднее левое крыло", .08, "ffender"),
    "fr_fender": ("Переднее правое крыло", .08, "ffender"),
    "fl_door": ("Передняя левая дверь", .09, "door"),
    "fr_door": ("Передняя правая дверь", .09, "door"),
    "rl_door": ("Задняя левая дверь", .085, "door"),
    "rr_door": ("Задняя правая дверь", .085, "door"),
    "rl_fender": ("Заднее левое крыло", .09, "rfender"),
    "rr_fender": ("Заднее правое крыло", .09, "rfender"),
}
ORDER = list(PANELS)

# тип: (название, значок, износ от, износ до)
DEFECT_TYPES = {
    "rust": ("Рыжик", "🟠", 18, 28),
    "chips": ("Сколы до грунта", "⚪", 6, 10),
    "scratch": ("Царапина до грунта", "〰️", 12, 18),
    "scratch_clear": ("Царапины по лаку", "〰️", 8, 14),
    "haze": ("Помутнел лак", "🌫️", 12, 20),
    "dent": ("Вмятина", "🔨", 30, 42),
    "dent_crack": ("Вмятина с заломом, краска треснула", "🔨", 45, 60),
    "rot": ("Сквозная ржавчина", "🟤", 75, 90),
}
KIND_DEFECTS = {
    "door": [("rust", 30), ("chips", 22), ("scratch", 20), ("dent", 16), ("dent_crack", 10), ("scratch_clear", 12)],
    "ffender": [("chips", 26), ("rust", 22), ("dent", 16), ("scratch", 16), ("rot", 12)],
    "rfender": [("rust", 28), ("rot", 18), ("dent", 18), ("scratch", 16), ("chips", 12)],
    "hood": [("chips", 34), ("scratch_clear", 26), ("haze", 18), ("dent", 12), ("rust", 10)],
    "roof": [("haze", 50), ("dent", 22), ("scratch_clear", 28)],
    "trunk": [("chips", 26), ("rust", 26), ("scratch_clear", 22), ("dent", 18)],
    "bumper": [("scratch", 46), ("chips", 30), ("scratch_clear", 24)],
}
DAMAGED_PANELS = {"Отличное": (0, 1), "Хорошее": (1, 2), "Среднее": (2, 4), "Уставшее": (3, 6)}
# сколько максимум может прибавить весь кузовной ремонт — не дороже, чем разница состояний
BONUS_CAP = {"Отличное": .03, "Хорошее": .08, "Среднее": .14, "Уставшее": .22}

# Расходники: (название, значок, цена упаковки, штук в упаковке, зачем)
SUPPLIES = {
    "p80": ("Круги P80", "🟤", 450, 10, "Ржавчина и краска до металла"),
    "p180": ("Круги P180", "🟫", 450, 10, "Переход и шлифовка шпаклёвки"),
    "p500": ("Круги P500", "⬜", 500, 10, "Шлифовка грунта под краску"),
    "p1500": ("Круги P1500", "⬛", 600, 5, "Срезать подтёки и сорность"),
    "putty": ("Шпаклёвка + отвердитель", "🪣", 950, 4, "Заполняет ямки и вмятины"),
    "guide": ("Проявочное покрытие", "⚫", 1200, 10, "Чёрная пыль показывает ямки"),
    "tape": ("Скотч и бумага", "🧻", 350, 3, "Маскировка вокруг ремонта"),
    "silicone": ("Антисиликон + салфетки", "🧴", 450, 6, "Обезжирить перед покраской"),
    "primer": ("Грунт 2К", "🩶", 1600, 3, "Изолирует металл и шпаклёвку"),
    "paint": ("Краска по коду", "🎨", 1900, 2, "Колеровка под цвет машины"),
    "clear": ("Лак 2К + отвердитель", "💧", 1700, 3, "Блеск и защита краски"),
    "paste": ("Пасты: абразив + финиш", "✨", 1400, 8, "Полировка до зеркала"),
}
SUP_KEY = "sup:"   # в player_parts расходники лежат под ключом sup:<id>

# Инструмент малярки: добавляется в SHOP_ITEMS (группа paint)
TOOLS = {
    "sander": {"title": "Эксцентриковая шлифмашинка", "icon": "🌀", "price": 9_500, "group": "paint",
               "description": "Снимает ржавчину и старую краску, шлифует шпаклёвку и грунт. Круги на липучке — от P80 до P1500."},
    "paint_gun": {"title": "Краскопульт HVLP + компрессор", "icon": "🔫", "price": 22_000, "group": "paint",
                  "description": "Грунт, база и лак ложатся ровным слоем. Задержал на месте — подтёк."},
    "polisher": {"title": "Полировальная машинка", "icon": "💿", "price": 8_500, "group": "paint",
                 "description": "Убирает царапины по лаку, шагрень, сорность и границу перехода."},
    "ir_lamp": {"title": "ИК-лампа для сушки", "icon": "🔆", "price": 6_500, "group": "paint",
                "description": "Сушит шпаклёвку, грунт и лак за минуты вместо суток."},
    "spotter": {"title": "Споттер с обратным молотком", "icon": "⚡", "price": 14_000, "group": "paint",
                "description": "Приваривает шайбу к голому металлу и вытягивает вмятину. Нужен для восстановления."},
}

_LOCAL = {"p80": 1, "p180": 1, "p500": 1, "p1500": 1, "putty": 1, "guide": 1, "tape": 1, "silicone": 1, "primer": 1, "paint": 1, "clear": 1, "paste": 1}
FLOW_NEEDS = {
    "polish": ({"paste": 1}, ["polisher"]),
    "haze": ({"paste": 1}, ["polisher"]),
    "rust": (_LOCAL, ["sander", "paint_gun", "ir_lamp", "polisher"]),
    "chip": (_LOCAL, ["sander", "paint_gun", "ir_lamp", "polisher"]),
    "scratch": (_LOCAL, ["sander", "paint_gun", "ir_lamp", "polisher"]),
    "rust_panel": ({**_LOCAL, "paint": 2, "clear": 2}, ["sander", "paint_gun", "ir_lamp", "polisher"]),
    "dent": ({**_LOCAL, "putty": 2}, ["sander", "spotter", "paint_gun", "ir_lamp", "polisher"]),
    "newpart": ({"p500": 1, "silicone": 1, "paint": 2, "clear": 2}, ["sander", "paint_gun", "ir_lamp"]),
}


def parse_work(value):
    if isinstance(value, dict):
        return value
    try:
        res = json.loads(value or "{}")
        return res if isinstance(res, dict) else {}
    except (ValueError, TypeError):
        return {}


def panel_defects(car_id, condition):
    """Дефекты кузова машины: {panel: {"wear": %, "defects": [{"t": тип, "s": место 0..1}]}}."""
    rng = random.Random(f"body:{car_id}")
    lo, hi = DAMAGED_PANELS.get(condition, (1, 2))
    chosen = set(rng.sample(ORDER, rng.randint(lo, hi)))
    out = {}
    for key in ORDER:
        _, _, kind = PANELS[key]
        prng = random.Random(f"body:{car_id}:{key}")
        base = prng.randint(1, 5)
        k_roll, picks = prng.random(), [prng.random() for _ in range(3)]
        wears, slots = [prng.random() for _ in range(3)], [prng.random() for _ in range(3)]
        defects = []
        if key in chosen:
            pool = [(t, w) for t, w in KIND_DEFECTS[kind] if t != "rot" or condition in ("Среднее", "Уставшее")]
            n = 1 if k_roll < .7 else 2
            for j in range(n):
                total = sum(w for _, w in pool)
                r, acc = picks[j] * total, 0
                for t, w in pool:
                    acc += w
                    if r <= acc:
                        lo_w, hi_w = DEFECT_TYPES[t][2], DEFECT_TYPES[t][3]
                        defects.append({"t": t, "w": round(lo_w + (hi_w - lo_w) * wears[j]), "s": round(slots[j], 3)})
                        pool = [(tt, ww) for tt, ww in pool if tt != t]
                        break
        if defects:
            ws = sorted((d["w"] for d in defects), reverse=True)
            wear = min(95, ws[0] + round(.35 * sum(ws[1:])))
        else:
            wear = base
        out[key] = {"wear": wear, "defects": defects}
    return out


def _scale(car_id, condition, price):
    """Нормируем прибавки, чтобы весь кузов не стоил дороже разницы состояний."""
    raw = panel_defects(car_id, condition)
    total = sum(price * p["wear"] / 100 * PANELS[k][1] for k, p in raw.items() if p["defects"])
    cap = price * BONUS_CAP.get(condition, .1)
    return raw, (min(1.0, cap / total) if total else 1.0)


def options(key, panel, full):
    """Варианты ремонта детали. full — сколько добавит к цене деталь «как новая»."""
    types = {d["t"] for d in panel["defects"]}
    if not types:
        return {}
    roof = key == "roof"
    bumper = key in ("fbumper", "rbumper")
    o = {}
    new = {"flow": "newpart", "label": "Заменить", "to": 0, "gain": full, "thick": "новая деталь, 130–170 мкм",
           "desc": "Новая деталь приходит в грунте: снять старую, поставить новую и покрасить", "part": key}
    if types <= {"scratch_clear", "haze"}:
        flow = "haze" if "haze" in types and "scratch_clear" not in types else "polish"
        o["paint"] = {"flow": flow, "label": "Отполировать", "to": 1, "gain": round(full * .95 / 100) * 100,
                      "thick": "родная краска остаётся", "desc": "Дефект только в лаке — краска не нужна. Абразивная и финишная паста"}
        o["restore"] = {"disabled": "Не нужно — дефект только в лаке, хватит полировки"}
        o["replace"] = {"disabled": "Не нужно — хватит полировки"}
    elif "rot" in types:
        o["paint"] = {"disabled": "Сквозную ржавчину не закрасить — через месяц вылезет снова"}
        o["restore"] = {"disabled": "Металл сгнил насквозь — дешевле поставить новую деталь"}
        o["replace"] = new
    elif types & {"dent", "dent_crack"}:
        o["paint"] = {"disabled": "Вмятину подкраской не убрать — металл надо сначала вытянуть"}
        o["restore"] = {"flow": "dent", "label": "Восстановить", "to": 6, "gain": round(full * .86 / 100) * 100,
                        "thick": "шпаклёвка 300–650 мкм в месте вмятины",
                        "desc": "Рихтовка споттером, шпаклёвка и покраска — восстановление всегда с покраской"}
        o["replace"] = new
    else:
        flow = "rust" if "rust" in types else "chip" if "chips" in types else "scratch"
        o["paint"] = {"flow": flow, "label": "Подкрасить", "to": 4, "gain": round(full * .82 / 100) * 100,
                      "thick": "местами 180–240 мкм — «подкрас»",
                      "desc": "Локальный ремонт: зачистка, шпаклёвка, грунт, цвет, лак и полировка"}
        if bumper:
            o["restore"] = {"disabled": "Бампер пластиковый — хватит подкраски"}
        else:
            o["restore"] = {"flow": "rust_panel", "label": "Покрасить деталь целиком", "to": 2, "gain": round(full * .88 / 100) * 100,
                            "thick": "вся деталь 170–210 мкм — «крашеная»",
                            "desc": "Тот же ремонт, но база и лак на всю деталь — без границы перехода"}
        o["replace"] = new
    if roof and "replace" in o and not o["replace"].get("disabled"):
        o["replace"] = {"disabled": "Крышу меняют только после переворота — это не к нам"}
    for opt in o.values():
        if opt.get("flow"):
            sup, tools = FLOW_NEEDS[opt["flow"]]
            opt["supplies"] = dict(sup)
            opt["tools"] = list(tools)
    return o


def supply_cost(need):
    """Сколько стоят расходники на один ремонт (по цене штуки из упаковки)."""
    return round(sum(SUPPLIES[s][2] / SUPPLIES[s][3] * n for s, n in need.items()))


def view(car, part_prices, stock, tools_owned, part_tools, replaced=(), accident=(), sale=lambda price: price,
         fee=lambda flow, gain, supplies: 0):
    """Кузов машины для мастерской: детали с износом, дефектами, вариантами и тем, чего не хватает.
    replaced — детали, которые уже заменили обычным ремонтом (после ДТП): они новые, без дефектов.
    accident — детали после ДТП, которые ещё ждут замены: подкрашивать их нет смысла.
    sale — цена расходника для этого игрока (скидка района).
    fee — доплата за краску и материалы под дорогую машину (parts.paint_fee): списывается, когда работа сделана."""
    price = int(car.get("price") or 0)
    work = parse_work(car.get("body_work"))
    raw, k = _scale(car["id"], car.get("condition"), price)
    panels = []
    for key in ORDER:
        p = raw[key]
        title = PANELS[key][0]
        done = work.get(key)
        item = {"key": key, "title": title, "wear": p["wear"], "defects": [
            {"t": d["t"], "s": d["s"], "label": DEFECT_TYPES[d["t"]][0], "icon": DEFECT_TYPES[d["t"]][1]} for d in p["defects"]]}
        if key in replaced and not done:
            item.update(wear=1, defects=[], replaced=True)
        elif done:
            item.update(done=True, wear=int(done.get("w", 3)), action=done.get("a"), flow=done.get("f"), quality=int(done.get("q", 0)),
                        gain=int(done.get("g", 0)), thick=int(done.get("t", 0)), defects=[])
        elif p["defects"] and key in accident:
            item.update(accident=True, options={}, best=None)
        elif p["defects"]:
            full = round(price * p["wear"] / 100 * PANELS[key][1] * k / 500) * 500
            opts = options(key, p, full)
            for name, opt in opts.items():
                if opt.get("disabled"):
                    continue
                need = opt.get("supplies", {})
                opt["fee"] = fee(opt["flow"], opt["gain"], supply_cost(need))
                opt["cost"] = supply_cost(need) + opt["fee"]
                opt["missing_supplies"] = {s: n - stock.get(SUP_KEY + s, 0) for s, n in need.items() if stock.get(SUP_KEY + s, 0) < n}
                opt["missing_cost"] = sum(sale(SUPPLIES[s][2]) * -(-n // SUPPLIES[s][3]) for s, n in opt["missing_supplies"].items())
                tools = list(opt.get("tools", []))
                if opt.get("part"):
                    tools += [t for t in part_tools.get(key, []) if t not in tools]
                    opt["part_price"] = part_prices.get(key, 0)
                    opt["part_qty"] = stock.get(key, 0)
                opt["tools"] = tools
                opt["missing_tools"] = [t for t in tools if t not in tools_owned]
            item["options"] = opts
            item["best"] = best_option(opts)
        panels.append(item)
    return {"panels": panels, "supplies": {s: stock.get(SUP_KEY + s, 0) for s in SUPPLIES}}


def best_option(opts):
    """Что выгоднее: прибавка к цене минус расходники и деталь."""
    best, score = None, -1e18
    for name, o in opts.items():
        if o.get("disabled"):
            continue
        s = o["gain"] - o.get("cost", 0) - (o.get("part_price", 0) if o.get("part") else 0)
        if s > score:
            best, score = name, s
    return best


def bonus(car):
    """Сколько кузовной ремонт добавил к цене машины."""
    return sum(int(w.get("g", 0)) for w in parse_work(car.get("body_work")).values())


def thickness(car):
    """Толщина ЛКП после ремонта: {panel: мкм}."""
    return {k: int(w["t"]) for k, w in parse_work(car.get("body_work")).items() if w.get("t")}


def thick_after(flow, rng, base):
    if flow in ("polish", "haze"):
        return max(80, base - rng.randint(3, 7))
    if flow == "dent":
        return rng.randint(320, 650)
    if flow == "rust_panel":
        return rng.randint(170, 210)
    if flow == "newpart":
        return rng.randint(130, 170)
    return rng.randint(180, 240)
