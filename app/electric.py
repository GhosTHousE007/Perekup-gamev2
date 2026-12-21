"""Электрика машины: симптомы, настоящие причины и прозвонка мультиметром.

Симптом видно (садится аккумулятор, не заводится…), а что именно сломано — только после прозвонки.
Без мультиметра чинят наугад: меняют детали по очереди, помогает только настоящая причина.
Всё случайное — от id машины: одна и та же машина всегда показывает одни и те же цифры.
"""
import random

LEAK = "Садится аккумулятор"
CHARGE = "Не заряжает генератор"
GROUND = "Плохая масса"
FUSE = "Сгорел предохранитель"
NO_START = "Не заводится"
DEFECTS = [LEAK, CHARGE, GROUND, FUSE]        # попадаются у любых машин
ALL = DEFECTS + [NO_START]                    # «не заводится» — отдельные объявления «как есть»
UNKNOWN = "Проблемы с электрикой — причина неизвестна"
TOOL = "multimeter"

# (ключ, название, иконка, цена, раздел магазина)
PARTS = [
    ("battery", "Аккумулятор", "🔋", 8_500, "Электрика"),
    ("alternator", "Генератор", "🌀", 18_000, "Электрика"),
    ("relay", "Реле", "🔲", 1_200, "Электрика"),
    ("fuse", "Предохранитель", "🔸", 300, "Электрика"),
    ("ground_strap", "Провод массы", "🪢", 1_500, "Электрика"),
]
PART_TOOLS = {"battery": ["ratchet", "s10"], "alternator": ["ratchet", "s13"], "ground_strap": ["ratchet", "s10"],
              "relay": [], "fuse": []}

# Что можно поменять наугад по симптому. Поможет только настоящая причина.
CANDIDATES = {
    LEAK: ["battery", "relay"],
    CHARGE: ["battery", "alternator"],
    GROUND: ["battery", "ground_strap"],
    FUSE: ["relay", "fuse"],
    NO_START: ["battery", "fuse", "ground_strap"],
}
PENALTY = {LEAK: .04, CHARGE: .05, GROUND: .03, FUSE: .03, NO_START: .2}

# Блок предохранителей под капотом.
FUSES = [
    {"id": "F1", "title": "Фары", "icon": "💡", "amp": 15},
    {"id": "F2", "title": "Стеклоподъёмники", "icon": "🪟", "amp": 30},
    {"id": "F3", "title": "Магнитола", "icon": "📻", "amp": 10},
    {"id": "F4", "title": "Центральный замок", "icon": "🔒", "amp": 15},
    {"id": "F5", "title": "Вентилятор", "icon": "💨", "amp": 30},
    {"id": "F6", "title": "Бензонасос", "icon": "⛽", "amp": 15},
    {"id": "F7", "title": "Подсветка салона", "icon": "🔦", "amp": 7.5},
    {"id": "F8", "title": "Сигнализация", "icon": "🚨", "amp": 10},
    {"id": "F9", "title": "Прикуриватель", "icon": "🔌", "amp": 20},
    {"id": "F10", "title": "Зажигание", "icon": "🔑", "amp": 25},
]
FUSE_BY_ID = {f["id"]: f for f in FUSES}
LEAK_FUSES = ["F3", "F4", "F5", "F7", "F8"]
LEAK_TEXT = {
    "F3": "магнитола не засыпает — залипло реле питания",
    "F4": "залипло реле центрального замка",
    "F5": "вентилятор крутится с заглушенным мотором — залипло реле",
    "F7": "не гаснет подсветка салона — залипло реле",
    "F8": "сигнализация не уходит в сон — залипло реле",
}
BLOWN_FUSES = ["F1", "F2", "F9"]
BLOWN_TEXT = {"F1": "не горят фары", "F2": "не работают стеклоподъёмники", "F9": "не работает прикуриватель"}
NOSTART_FUSES = ["F6", "F10"]
NOSTART_FUSE_TEXT = {"F6": "бензонасос не качает — мотор не схватывает", "F10": "нет зажигания — мотор не схватывает"}


def _rng(car_id, what):
    return random.Random(f"elec:{car_id}:{what}")


def volts(v):
    return f"{v:.2f}".replace(".", ",")


def cause(car_id, defect):
    """Какая деталь на самом деле виновата."""
    if defect == NO_START:
        return _rng(car_id, "nostart").choices(["battery", "fuse", "ground_strap"], weights=[40, 35, 25])[0]
    return {LEAK: "relay", CHARGE: "alternator", GROUND: "ground_strap", FUSE: "fuse"}[defect]


def leak_fuse(car_id):
    return _rng(car_id, "leak").choice(LEAK_FUSES)


def blown_fuses(car_id, defects):
    """Сгоревшие предохранители: [(id, из-за какой неисправности)]."""
    out = []
    if FUSE in defects:
        out.append((_rng(car_id, "fuse").choice(BLOWN_FUSES), FUSE))
    if NO_START in defects and cause(car_id, NO_START) == "fuse":
        out.append((_rng(car_id, "nsfuse").choice(NOSTART_FUSES), NO_START))
    return out


def scenario(car_id, defects):
    """Что покажет мультиметр на каждом шаге прозвонки. Значения — вольты и амперы."""
    d = set(defects)
    r = _rng(car_id, "volt")
    ns = cause(car_id, NO_START) if NO_START in d else None
    rest = r.uniform(12.55, 12.78)
    if LEAK in d:
        rest = r.uniform(11.95, 12.25)
    if CHARGE in d:
        rest = min(rest, r.uniform(12.05, 12.32))
    if ns == "battery":
        rest = r.uniform(10.3, 11.1)
    crank = rest - r.uniform(1.8, 2.3)
    if ns == "battery":
        crank = r.uniform(6.6, 7.6)            # стартер еле крутит
    elif ns == "ground_strap":
        crank = rest - r.uniform(.12, .3)       # стартер щёлкает — ток не идёт
    run = None if ns else (r.uniform(12.1, 12.38) if CHARGE in d else r.uniform(14.02, 14.42))
    drop = r.uniform(.01, .045)
    if GROUND in d:
        drop = r.uniform(.55, .9)
    if ns == "ground_strap":
        drop = r.uniform(1.7, 2.6)
    leak = r.uniform(.022, .042)
    lf = leak_fuse(car_id) if LEAK in d else None
    if lf:
        leak = r.uniform(.34, .62)
    blown = {fid for fid, _ in blown_fuses(car_id, d)}
    # без предохранителя ток утечки чуть меньше: каждая цепь что-то да берёт
    fuses = [{**f, "leak": f["id"] == lf, "blown": f["id"] in blown, "draw": round(r.uniform(.0, .012), 3)} for f in FUSES]
    return {
        "rest": round(rest, 2), "crank": round(crank, 2), "run": round(run, 2) if run else None,
        "drop": round(drop, 2), "leak": round(leak, 3), "leak_ok": round(r.uniform(.022, .038), 3),
        "starts": ns is None, "nostart": ns, "fuses": fuses,
    }


def findings(car_id, defects):
    """Диагноз после прозвонки: что нашли и какую деталь менять."""
    d = set(defects)
    sc = scenario(car_id, defects)
    blown = dict((why, fid) for fid, why in blown_fuses(car_id, d))
    out = []
    for dfc in [x for x in ALL if x in d]:
        part = cause(car_id, dfc)
        if dfc == LEAK:
            f = FUSE_BY_ID[leak_fuse(car_id)]
            text = f"Утечка {volts(sc['leak'])} А в цепи {f['id']} «{f['title']}»: {LEAK_TEXT[f['id']]}"
            where = f["id"]
        elif dfc == CHARGE:
            text = (f"Генератор не заряжает: на заведённом моторе {volts(sc['run'])} В вместо 14" if sc["run"]
                    else "Генератор не заряжает: на выходе B+ нет напряжения")
            where = "alternator"
        elif dfc == GROUND:
            text = f"Окислился провод массы: между мотором и минусом {volts(sc['drop'])} В"
            where = "ground"
        elif dfc == FUSE:
            f = FUSE_BY_ID[blown[FUSE]]
            text = f"Сгорел {f['id']} «{f['title']}» — {BLOWN_TEXT[f['id']]}"
            where = f["id"]
        else:
            if part == "battery":
                text = f"Аккумулятор мёртвый: {volts(sc['rest'])} В, стартер еле крутит"
                where = "battery"
            elif part == "fuse":
                f = FUSE_BY_ID[blown[NO_START]]
                text = f"Сгорел {f['id']} «{f['title']}»: {NOSTART_FUSE_TEXT[f['id']]}"
                where = f["id"]
            else:
                text = f"Нет массы на моторе: при прокрутке теряется {volts(sc['drop'])} В, стартер щёлкает"
                where = "ground"
        out.append({"defect": dfc, "part": part, "text": text, "where": where})
    return out


def quick_report(car_id, defects):
    """Мультиметр на осмотре у продавца: три быстрых замера без разборки."""
    sc = scenario(car_id, defects)
    rest, run, leak = sc["rest"], sc["run"], sc["leak"]
    rows = [{
        "key": "battery", "title": "Аккумулятор", "value": f"{volts(rest)} В",
        "state": "ok" if rest >= 12.45 else "warn" if rest >= 11.8 else "bad",
        "note": "заряжен" if rest >= 12.45 else "разряжен" if rest >= 11.8 else "сел в ноль",
    }]
    if run is None:
        rows.append({"key": "charge", "title": "Зарядка", "value": "—", "state": "bad", "note": "мотор не заводится"})
    else:
        rows.append({"key": "charge", "title": "Зарядка", "value": f"{volts(run)} В",
                     "state": "ok" if run >= 13.6 else "bad", "note": "в норме" if run >= 13.6 else "генератор не заряжает"})
    rows.append({"key": "leak", "title": "Утечка тока", "value": f"{volts(leak)} А",
                 "state": "ok" if leak < .06 else "bad", "note": "в норме" if leak < .06 else "что-то сажает аккумулятор"})
    return rows


NOSTART_TEXTS = [
    "Не заводится. Причину не искал — продаю как есть, без торга по мелочам.",
    "Машина не заводится: крутит и не схватывает. Разбираться некогда, отдам дешевле рынка.",
    "Встала и больше не завелась. Электрик сказал «дорого», продаю как есть.",
    "Не заводится, стоит под окном. Кузов и салон хорошие, заберите на эвакуаторе.",
]
