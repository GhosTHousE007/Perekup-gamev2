"""Живой торг: имена, характеры, оценка сообщений игрока (тон, аргументы) и решения по цене."""
import hashlib
import json
import random
import re

# ---------------------------------------------------------
# ИМЕНА (~1000 разных собеседников)
# ---------------------------------------------------------

MALE = """Александр Алексей Анатолий Андрей Антон Аркадий Арсений Артём Артур Богдан Борис Вадим Валентин
Валерий Василий Виктор Виталий Владимир Владислав Вячеслав Геннадий Георгий Герман Глеб Григорий Давид Даниил
Денис Дмитрий Евгений Егор Захар Иван Игорь Илья Кирилл Константин Лев Леонид Макар Максим Марат Марк Матвей
Михаил Никита Николай Олег Павел Пётр Роберт Родион Роман Руслан Семён Сергей Станислав Степан Тарас Тимофей
Тимур Фёдор Филипп Эдуард Юрий Ярослав Ашот Арсен Рустам Ильдар Ринат Айдар Тагир Заур Гоша Эльдар Самвел
Карен Вагиф Расул Ахмед Камиль Альберт Данияр Нурлан Азамат Гарик Вован Толик Жека Серёга Димон Санёк""".split()

FEMALE = """Анна Алина Алёна Алла Анастасия Ангелина Валентина Валерия Вера Вероника Виктория Галина Дарья
Диана Ева Евгения Екатерина Елена Елизавета Жанна Зарина Злата Инна Ирина Карина Кристина Ксения Лариса
Лилия Любовь Людмила Маргарита Марина Мария Милана Надежда Наталья Нина Оксана Олеся Ольга Полина Раиса
Регина Светлана София Таисия Тамара Татьяна Ульяна Эльвира Юлия Яна Камила Лейла Гульнара""".split()

SURNAME_LETTERS = "АБВГДЕЗИКЛМНОПРСТУФХЧШЮЯ"


def _build_names():
    rnd = random.Random(20261213)
    pool = set()
    for name in MALE + FEMALE:
        pool.add(name)
    while len(pool) < 1000:
        name = rnd.choice(MALE * 2 + FEMALE)
        pool.add(f"{name} {rnd.choice(SURNAME_LETTERS)}.")
    return sorted(pool)


NAMES = _build_names()
FEMALE_SET = set(FEMALE)


def is_female(name):
    return str(name or "").split(" ")[0] in FEMALE_SET


def random_name(exclude=()):
    exclude = set(exclude)
    for _ in range(20):
        name = random.choice(NAMES)
        if name not in exclude:
            return name
    return random.choice(NAMES)


# ---------------------------------------------------------
# ХАРАКТЕРЫ
# ---------------------------------------------------------
# concede — насколько щедро уступает (1 — обычно), weak — уступает ли «просто так»,
# tolerance — сколько грубости терпит, patience — сколько пустых «скинь» выдержит.

CHARACTERS = {
    "stubborn": {
        "title": "Упёртый", "concede": 0.6, "weak": 0, "tolerance": 2, "patience": 2, "budget": 0.97,
        "style": "Ты упёртый и немногословный. Просто так цену не снижаешь, уступаешь только по делу — "
                 "если тебе указали на реальный недостаток. На «ну скинь» отвечаешь коротко и холодно.",
    },
    "business": {
        "title": "Деловой", "concede": 0.9, "weak": 0, "tolerance": 2, "patience": 3, "budget": 1.0,
        "style": "Ты деловой и вежливый, говоришь по существу, без эмоций. Уважаешь аргументы и цифры, "
                 "на пустые просьбы скинуть просишь объяснить, почему.",
    },
    "easy": {
        "title": "Сговорчивый", "concede": 1.25, "weak": 1, "tolerance": 3, "patience": 4, "budget": 1.04,
        "style": "Ты добродушный и сговорчивый, любишь поболтать. Немного можешь уступить и просто так, "
                 "но за реальные недостатки уступаешь заметнее.",
    },
    "touchy": {
        "title": "Обидчивый", "concede": 0.9, "weak": 0, "tolerance": 1, "patience": 3, "budget": 0.99,
        "style": "Ты обидчивый и вспыльчивый. Хамство и подколки не терпишь — сразу обижаешься. "
                 "К вежливым людям относишься хорошо и готов уступить за дельный довод.",
    },
    "hurry": {
        "title": "Торопится", "concede": 1.15, "weak": 1, "tolerance": 2, "patience": 2, "budget": 1.02,
        "style": "Ты торопишься, деньги или машина нужны срочно. Пишешь коротко. Готов немного уступить "
                 "ради быстрой сделки, но долгие препирательства тебя раздражают.",
    },
    "elder": {
        "title": "Пенсионер", "concede": 1.0, "weak": 0, "tolerance": 2, "patience": 3, "budget": 0.98,
        "style": "Ты пожилой человек, обращаешься на «вы», немного старомодный. Ценишь вежливость "
                 "и уважение, хамов не любишь. Уступаешь, если тебе спокойно объяснят причину.",
    },
    "cunning": {
        "title": "Хитрый", "concede": 0.75, "weak": 0, "tolerance": 3, "patience": 3, "budget": 0.96,
        "style": "Ты хитрый и опытный в торге, любишь набивать цену и рассказывать, какой ты молодец. "
                 "Уступаешь только когда тебя ловят на конкретном недостатке, и то неохотно.",
    },
}

CHAR_KEYS = list(CHARACTERS)
CHAR_WEIGHTS = [16, 18, 18, 12, 10, 12, 14]


def pick_character(seed=None):
    rnd = random.Random(seed) if seed is not None else random
    return rnd.choices(CHAR_KEYS, weights=CHAR_WEIGHTS)[0]


def seller_character(car_id):
    return pick_character(int(hashlib.md5(f"seller:{car_id}".encode()).hexdigest(), 16))


def char(key):
    return CHARACTERS.get(key) or CHARACTERS["business"]


def gender_hint(name):
    return " Ты женщина — говори о себе в женском роде." if is_female(name) else ""


# ---------------------------------------------------------
# ОЦЕНКА СООБЩЕНИЯ ИГРОКА
# ---------------------------------------------------------

RUDE_WORDS = [
    "дурак", "идиот", "дебил", "тупой", "тупая", "лох", "чмо", "урод", "кретин", "придурок", "овощ",
    "заткнись", "пошел на", "пошёл на", "пошел ты", "пошёл ты", "отвали", "нахер", "ведро с болтами",
    "кидала", "мошенник", "барыга", "охренел", "офигел", "крыса",
    # английский
    "idiot", "stupid", "moron", "dumb", "loser", "shut up", "get lost", "scammer", "fraud", "piece of junk", "rust bucket",
]
OBSCENE = re.compile(r"\b(бля|бляд|сук[аи]|хуй|хуе|хуё|пизд|ебан|ебал|еба[тл]|нахуй|мудак|гандон|пидор|сосн|fuck|shit|bitch|asshole|bastard|dick|cunt)", re.I)
APOLOGY = ["извин", "прост", "сорян", "погорячил", "не хотел обидеть", "был не прав", "была не права",
           "sorry", "apolog", "my bad", "didn't mean", "i was wrong"]
POLITE = ["пожалуйста", "спасибо", "будьте добры", "благодар", "уважаем", "please", "thank", "kindly", "appreciate"]
WEAK = ["скинь", "скинете", "скиньте", "уступи", "уступите", "дешевле", "торг", "дорого", "снизь",
        "снизите", "подвинь", "подвиньтесь", "сбавь", "давай дешевле", "меньше", "последняя цена",
        "добавь", "добавьте", "накинь", "накиньте", "подними", "поднимите", "дороже", "мало", "маловато",
        "cheaper", "discount", "lower", "too much", "expensive", "come down", "drop the price", "best price", "final price",
        "more", "raise", "too low", "add a bit"]

# Ключевые слова для аргументов: id аргумента → корни слов.
ARG_WORDS = {
    "Битая фара": ["фар", "headlight", "headlamp"],
    "Крашеное крыло после ДТП": ["крыл", "краш", "дтп", "перекрас", "шпакл", "толщином", "fender", "repaint", "accident", "crash", "filler", "paint gauge", "paint meter"],
    "Скручен пробег": ["скруч", "смотан", "скрут", "пробег не", "реальный пробег", "rolled back", "tampered", "clocked", "real mileage", "odometer"],
    "Проблемы с коробкой передач": ["коробк", "акпп", "пинк", "толчк", "коробка", "gearbox", "transmission", "shifts", "jerk"],
    "Горит Check Engine": ["чек", "check", "ошибк", "троит", "двигател", "мотор", "check engine", "error", "misfire", "engine light"],
    "Подтекает масло из двигателя": ["масл", "течь", "течёт", "подтек", "сопл", "oil", "leak"],
    "Стучит передняя подвеска": ["подвеск", "стук", "стучит", "рычаг", "амортиз", "ходов", "suspension", "knock", "shock", "control arm"],
    "Изношены тормозные диски": ["тормоз", "диск", "колодк", "brake", "rotor", "pads"],
    "Изношена резина": ["резин", "шин", "колёс", "колес", "протектор", "лысая", "tire", "tyre", "tread", "bald"],
    "Не работает кондиционер": ["кондиц", "кондей", "климат", "air con", "a/c", "aircon", "air conditioning", "climate"],
    "Трещина на лобовом стекле": ["лобов", "стекл", "трещин", "windshield", "windscreen", "crack", "glass"],
    "Ржавчина на порогах": ["ржав", "рыжик", "порог", "гнил", "коррози", "rust", "sill", "corrosion", "rot"],
    "mileage": ["пробег", "км", "накатан", "mileage", "km", "miles", "high mileage"],
    "age": ["год", "старая", "старый", "возраст", "лет", "year", "old", "age"],
    "market": ["рынке", "рынок", "авито", "объявлени", "такие стоят", "аналог", "дешевле продают", "у других", "market", "listing", "others sell", "same car", "similar"],
    "repairs": ["поменял", "заменил", "замен", "новые", "новая", "новый", "вложен", "сделал", "отремонт", "починил", "replaced", "new parts", "repaired", "fixed", "invested", "serviced"],
    "body": ["покрас", "подкрас", "кузов", "полиров", "отполир", "вмятин", "рыжик", "ржавчин", "лкп", "краск", "paint", "polish", "dent", "body", "scratch"],
    "condition": ["состояни", "ухожен", "не бит", "небит", "родная краска", "в идеале", "ровн", "чист", "condition", "well kept", "clean", "no accidents", "original paint", "mint"],
}


def heuristic(message, valid_args):
    text = message.lower().replace("ё", "е")
    rude = sum(1 for w in RUDE_WORDS if w.replace("ё", "е") in text)
    obscene = bool(OBSCENE.search(text))
    tone = "insult" if obscene or rude >= 2 else "rude" if rude else (
        "polite" if any(w in text for w in POLITE) else "neutral")
    args = [a for a in valid_args if any(w in text for w in ARG_WORDS.get(a, []))]
    return {
        "tone": tone,
        "apology": any(w in text for w in APOLOGY),
        "bargain": any(w in text for w in WEAK),
        "args": args,
        "bluff": False,
    }


CLASSIFY_PROMPT = """Ты — анализатор переписки в игре про перекупов автомобилей. Оцени ПОСЛЕДНЕЕ сообщение игрока.
Роль игрока: {role}.
Факты о машине: {facts}
Допустимые аргументы (id → что значит):
{args}
Верни ТОЛЬКО JSON без пояснений:
{{"tone": "polite|neutral|rude|insult", "apology": true/false, "bargain": true/false, "args": [id,...], "bluff": true/false}}
tone: rude — ТОЛЬКО явное хамство в адрес человека (обзывательства, «заткнись», «отвали», издёвки над ним).
НЕ грубость: обращение на «ты», твёрдый тон, «не возьму дороже X», перечисление недостатков машины,
ссылки на сканер/толщиномер, низкая цена, разговорный стиль, опечатки. Сомневаешься — ставь neutral.
insult — мат или прямые оскорбления человека. bargain — игрок просит {bargain_what}.
args — только те допустимые аргументы, которые игрок РЕАЛЬНО и по существу привёл в этом сообщении.
bluff — игрок выдумывает недостаток или факт, которого нет в фактах."""


def classify(ai_call, message, role, facts, valid_args, bargain_what):
    """ai_call(system, user) -> str. При ошибке ИИ — простая проверка по словам."""
    base = heuristic(message, valid_args)
    if not ai_call or not valid_args and base["tone"] in ("polite", "neutral") and not base["bargain"]:
        return base
    try:
        lines = "\n".join(f"- {a}: {valid_args[a]}" for a in valid_args) or "- (нет)"
        raw = ai_call(CLASSIFY_PROMPT.format(role=role, facts=facts, args=lines, bargain_what=bargain_what),
                      message)
        m = re.search(r"\{.*\}", raw or "", re.S)
        if not m:
            return base
        data = json.loads(m.group(0))
        tone = data.get("tone") if data.get("tone") in ("polite", "neutral", "rude", "insult") else base["tone"]
        # Грубость засчитываем только по явным словам: ИИ может лишь смягчить оценку, но не ужесточить.
        if base["tone"] in ("rude", "insult"):
            tone = base["tone"] if tone not in ("rude", "insult") or base["tone"] == "insult" else tone
        elif tone in ("rude", "insult"):
            tone = "neutral"
        args = [a for a in (data.get("args") or []) if a in valid_args]
        return {
            "tone": tone,
            "apology": bool(data.get("apology")) or base["apology"],
            "bargain": bool(data.get("bargain")) or base["bargain"],
            "args": args or base["args"],
            "bluff": bool(data.get("bluff")),
        }
    except Exception as error:  # noqa: BLE001
        print(f"[HAGGLE CLASSIFY] {type(error).__name__}: {error}")
        return base


def mood_after(mood, verdict, character):
    """Настроение собеседника: грубость его роняет, извинения и вежливость — поднимают."""
    if verdict["tone"] == "insult":
        mood -= 2
    elif verdict["tone"] == "rude":
        mood -= 1
    elif verdict["apology"] and mood < 0:
        mood += 1
    elif verdict["tone"] == "polite" and mood < 1:
        mood += 0 if random.random() < 0.6 else 1
    if verdict["bluff"]:
        mood -= 1 if character in ("cunning", "touchy", "stubborn") else 0
    return max(-5, min(2, mood))


def offended(mood, character):
    return mood <= -char(character)["tolerance"] - 1
