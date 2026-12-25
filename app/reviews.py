"""Рейтинги и отзывы: ИИ-продавцы на рынке и сам игрок.

У каждого продавца есть скрытая «честность» 0..1. От неё зависят его рейтинг,
отзывы и то, сколько скрытых дефектов он прячет в машинах.
Игроку отзывы оставляют ИИ-покупатели и ИИ-продавцы после сделок.
"""
import json
import random
import re
from datetime import datetime, timedelta, timezone

from . import car_catalog, haggle
from .live import per_tx

# ---------------------------------------------------------
# ТАБЛИЦЫ
# ---------------------------------------------------------

def ensure_tables(conn, add_column):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS sellers (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            honesty REAL NOT NULL,
            rating REAL NOT NULL,
            reviews INTEGER NOT NULL DEFAULT 0,
            tags TEXT NOT NULL DEFAULT '{}',
            since_days INTEGER NOT NULL DEFAULT 30,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS reviews (
            id BIGSERIAL PRIMARY KEY,
            target_kind TEXT NOT NULL,
            target_id BIGINT NOT NULL,
            author_name TEXT NOT NULL,
            author_player BIGINT,
            role TEXT NOT NULL,
            stars INTEGER NOT NULL,
            tags TEXT NOT NULL DEFAULT '[]',
            text TEXT NOT NULL DEFAULT '',
            deal TEXT NOT NULL DEFAULT '',
            car_id BIGINT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            visible_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            notified INTEGER NOT NULL DEFAULT 0
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS reviews_target ON reviews (target_kind, target_id, visible_at DESC)")
    add_column(conn, "cars", "seller_id", "INTEGER")
    add_column(conn, "sellers", "kind", "TEXT NOT NULL DEFAULT 'seller'")
    add_column(conn, "buyer_chats", "person_id", "INTEGER")
    for name, definition in [
        ("disclosed", "TEXT NOT NULL DEFAULT '[]'"),
        ("missed", "TEXT NOT NULL DEFAULT '[]'"),
        ("lied", "INTEGER NOT NULL DEFAULT 0"),
    ]:
        add_column(conn, "buyer_chats", name, definition)


# ---------------------------------------------------------
# ПРОДАВЦЫ НА РЫНКЕ
# ---------------------------------------------------------

POS_TAGS = ["Честно о дефектах", "Вежливый", "Быстро отвечает", "Уступил в цене", "Машина как в описании"]
NEG_TAGS = ["Скрыл дефекты", "Скрутил пробег", "Грубил", "Долго отвечал", "Завысил цену"]


def _seller_stats(h, rng):
    count = int(rng.choice([rng.randint(2, 15), rng.randint(10, 60), rng.randint(40, 170)]))
    rating = max(1.8, min(5.0, 2.0 + 3.0 * h + rng.uniform(-0.15, 0.15)))
    if h > 0.85:
        rating = max(rating, 4.7)
    tags = {
        "Честно о дефектах": int(count * h * rng.uniform(0.6, 0.9)),
        "Вежливый": int(count * rng.uniform(0.3, 0.7) * (0.5 + h / 2)),
        "Быстро отвечает": int(count * rng.uniform(0.15, 0.4)),
        "Скрыл дефекты": int(count * (1 - h) * rng.uniform(0.4, 0.7)),
        "Скрутил пробег": int(count * (1 - h) * rng.uniform(0.1, 0.3)),
        "Грубил": int(count * (1 - h) * rng.uniform(0.05, 0.25)),
    }
    return round(rating, 1), count, {k: v for k, v in tags.items() if v > 0}


def _buyer_stats(h, rng):
    count = int(rng.choice([0, rng.randint(1, 8), rng.randint(5, 40)]))
    rating = max(2.0, min(5.0, 2.6 + 2.4 * h + rng.uniform(-0.2, 0.2)))
    tags = {
        "Вежливый": int(count * rng.uniform(0.3, 0.7) * (0.5 + h / 2)),
        "Быстро рассчитался": int(count * h * rng.uniform(0.4, 0.8)),
        "Жёстко торговался": int(count * rng.uniform(0.05, 0.3)),
        "Не приехал на осмотр": int(count * (1 - h) * rng.uniform(0.1, 0.4)),
        "Грубил": int(count * (1 - h) * rng.uniform(0.05, 0.3)),
    }
    return round(rating, 1), count, {k: v for k, v in tags.items() if v > 0}


NEW_SELLER = """
    INSERT INTO sellers (name, honesty, rating, reviews, tags, since_days, kind)
    VALUES """


def _seller_values(rng=random, kind="seller", name=None):
    honest = rng.random() < (0.7 if kind == "seller" else 0.8)
    h = rng.uniform(0.72, 1.0) if honest else rng.uniform(0.1, 0.5)
    rating, count, tags = (_seller_stats if kind == "seller" else _buyer_stats)(h, rng)
    return (name or haggle.random_name(), h, rating, count, json.dumps(tags, ensure_ascii=False), rng.randint(20, 1500), kind)


def new_sellers(conn, rows):
    out = []
    for i in range(0, len(rows), 200):
        part = rows[i:i + 200]
        out += conn.execute(NEW_SELLER + ", ".join(["(%s, %s, %s, %s, %s, %s, %s)"] * len(part)) + " RETURNING *",
                            [v for r in part for v in r]).fetchall()
    return out


def new_seller(conn, rng=random, kind="seller", name=None):
    return new_sellers(conn, [_seller_values(rng, kind, name)])[0]


def buyer_person(conn, chat):
    """Профиль ИИ-покупателя: создаётся при первом обращении и потом не меняется."""
    if chat.get("person_id"):
        row = conn.execute("SELECT * FROM sellers WHERE id=%s", (chat["person_id"],)).fetchone()
        if row:
            return row
    row = new_seller(conn, random.Random(f"buyer:{chat['id']}"), "buyer", chat["buyer_name"])
    conn.execute("UPDATE buyer_chats SET person_id=%s WHERE id=%s", (row["id"], chat["id"]))
    return row


def pick_sellers(conn, n, rng=random):
    """n продавцов для новых объявлений: иногда — тот, у кого уже есть машины на рынке, чаще — новый."""
    if n <= 0:
        return []
    again = sum(rng.random() < 0.35 for _ in range(n))
    out = conn.execute("""
        SELECT s.* FROM sellers s JOIN (
            SELECT seller_id FROM cars WHERE status='market' AND owner_id IS NULL AND seller_id IS NOT NULL
            GROUP BY seller_id HAVING COUNT(*) < 5 ORDER BY random() LIMIT %s) c ON c.seller_id=s.id
    """, (again,)).fetchall() if again else []
    out += new_sellers(conn, [_seller_values(rng) for _ in range(n - len(out))])
    rng.shuffle(out)
    return out


LIE_TEXTS = [
    "Не бита, не крашена. Торг только у капота.",
    "Один хозяин, бабушка ездила в церковь по воскресеньям. Вложений не требует.",
    "Сел и поехал! Всё родное, пробег родной.",
    "Состояние идеальное, без вложений. Небитая, некрашеная.",
    "Машина как новая, всё обслужено. Звоните, не пожалеете!",
]


def adjust_listing(seller, defects, all_defects, description, rng=random):
    """Нечестный продавец прячет больше дефектов и врёт в описании, честный — сам называет минусы."""
    h = float(seller["honesty"])
    defects = list(defects)
    if h < 0.5:
        extra = [d for d in all_defects if d not in defects]
        rng.shuffle(extra)
        defects += extra[:rng.randint(1, 2)]
        if rng.random() < 0.75:
            description = rng.choice(LIE_TEXTS)
    elif h > 0.75:
        if defects and rng.random() < 0.6:
            defects.pop(rng.randrange(len(defects)))
        if defects:
            d = defects[0]
            description = description.rstrip(".") + f". Из минусов честно скажу: {d[0].lower() + d[1:]}."
    return defects, description


def badge(rating, count):
    if count >= 5 and rating >= 4.5:
        return "good"
    if count >= 3 and rating < 3.5:
        return "bad"
    return ""


def distribution(rating, count, seed):
    """Сколько отзывов на каждую оценку 5..1 — правдоподобно для среднего rating."""
    rng = random.Random(seed)
    weights = []
    for s in (5, 4, 3, 2, 1):
        d = abs(s - rating)
        weights.append(max(0.02, 2.7 ** (-1.6 * d)) * rng.uniform(0.85, 1.15))
    tot = sum(weights)
    out = [round(count * w / tot) for w in weights]
    out[0] += count - sum(out)
    return {str(s): max(0, n) for s, n in zip((5, 4, 3, 2, 1), out)}


# --- тексты отзывов о продавцах ---
GOOD_TEXTS = [
    "Всё как в объявлении: толщиномер чистый, пробег родной.",
    "Сам показал все сколы и рассказал историю машины. Рекомендую.",
    "Нормальный мужик, без понтов. Немного уступил, расстались довольными.",
    "Документы в порядке, по технике вопросов нет. Спасибо!",
    "Ответил на все вопросы, дал проверить на подъёмнике.",
    "Честная машина за честные деньги. Редкость сейчас.",
    "Отдал второй комплект резины в подарок. Всё чётко.",
]
MID_TEXTS = [
    "Машина нормальная, но отвечал по полдня.",
    "В целом ок, но про сколы на капоте промолчал.",
    "Торговаться отказался совсем, хотя было за что.",
    "Приехал на час позже, но по машине претензий нет.",
]
BAD_TEXTS = [
    "«Не бита, не крашена» — а толщиномер показал под тысячу микрон.",
    "Через неделю застучала подвеска. На звонки больше не отвечает.",
    "Пробег скручен, сам признался только когда я нашёл.",
    "Грубил и торопил. Дома нашёл течь масла.",
    "Сказал, что всё обслужено. Ага, а горящий чек просто скинули перед показом.",
    "Обходите стороной. Вся правая сторона в шпаклёвке.",
]
BUYER_GOOD = [
    "Приехал вовремя, всё посмотрел и сразу рассчитался.",
    "Адекватный покупатель, без лишних вопросов.",
    "Вежливый, торговался по делу. Приятно иметь дело.",
    "Деньги перевёл сразу, документы оформили за час.",
]
BUYER_MID = [
    "Торговался очень долго, но в итоге договорились.",
    "Опоздал на осмотр на час, но купил.",
    "Нормальный, но придирался к каждой царапине.",
]
BUYER_BAD = [
    "Договорились на осмотр — не приехал и не предупредил.",
    "Сбивал цену в два раза и хамил. Не рекомендую.",
    "Забронировал машину и пропал на неделю.",
]
GOOD_TAGS = [["Честно о дефектах"], ["Вежливый"], ["Машина как в описании"], ["Честно о дефектах", "Вежливый"], ["Уступил в цене"]]
BAD_TAGS = [["Скрыл дефекты"], ["Скрутил пробег"], ["Грубил"], ["Скрыл дефекты", "Грубил"]]


def _random_car(rng):
    t = rng.choice(car_catalog.CATALOG)
    return f"{t['brand']} {t['model']}".replace("«", "").replace("»", "")


def generated_reviews(seller, n=6):
    """Последние отзывы о продавце (детерминированно по его id)."""
    rng = random.Random(f"seller-rev:{seller['id']}")
    rating = float(seller["rating"])
    out = []
    days = 1
    buyer = (seller.get("kind") or "seller") == "buyer"
    for _ in range(min(n, int(seller["reviews"]))):
        stars = int(round(max(1, min(5, rng.gauss(rating, 0.7 if rating > 4 else 1.0)))))
        name = rng.choice(haggle.NAMES)
        if buyer:
            verb = "Продала ему" if haggle.is_female(name) else "Продал ему"
            if stars >= 5:
                text, tags = rng.choice(BUYER_GOOD), rng.choice([["Вежливый"], ["Быстро рассчитался"], ["Вежливый", "Быстро рассчитался"]])
            elif stars >= 3:
                text, tags = rng.choice(BUYER_MID), rng.choice([["Жёстко торговался"], []])
            else:
                text, tags = rng.choice(BUYER_BAD), rng.choice([["Грубил"], ["Не приехал на осмотр"]])
            out.append({"author": name, "stars": stars, "text": text, "tags": tags,
                        "deal": f"{verb} {_random_car(rng)}", "days_ago": days})
            days += rng.randint(2, 20)
            continue
        verb = "Купила" if haggle.is_female(name) else "Купил"
        if stars >= 5:
            text, tags = rng.choice(GOOD_TEXTS), rng.choice(GOOD_TAGS)
        elif stars >= 3:
            text, tags = rng.choice(MID_TEXTS), rng.choice([["Долго отвечал"], ["Вежливый"], []])
        else:
            text, tags = rng.choice(BAD_TEXTS), rng.choice(BAD_TAGS)
        out.append({"author": name, "stars": stars, "text": text, "tags": tags,
                    "deal": f"{verb} {_random_car(rng)}", "days_ago": days})
        days += rng.randint(1, 9)
    return out


def apply_review(conn, seller_id, stars, tags):
    row = conn.execute("SELECT * FROM sellers WHERE id=%s FOR UPDATE", (seller_id,)).fetchone()
    if not row:
        return
    n = int(row["reviews"])
    rating = (float(row["rating"]) * n + stars) / (n + 1)
    t = json.loads(row["tags"] or "{}")
    for tag in tags:
        t[tag] = int(t.get(tag, 0)) + 1
    conn.execute("UPDATE sellers SET rating=%s, reviews=reviews+1, tags=%s WHERE id=%s",
                 (round(rating, 2), json.dumps(t, ensure_ascii=False), seller_id))


# ---------------------------------------------------------
# ОТКРОВЕННОСТЬ ИГРОКА В ЧАТЕ С ПОКУПАТЕЛЕМ
# ---------------------------------------------------------

DEFECT_WORDS = {
    "Скручен пробег": r"скру|смота|не родн\w* пробег|пробег не родн",
    "Крашеное крыло после ДТП": r"(?<!не )краш|(?<!не )бит\w* крыл|крыл|дтп|окрас|шпакл|(?<!не )была в аварии",
    "Подтекает масло из двигателя": r"масл|теч[ьё]|подтека|потеет|сопл",
    "Изношены тормозные диски": r"тормоз|колодк|диски",
    "Стучит передняя подвеска": r"подвес|стук|стуч|ходов|амортиз|рычаг",
    "Ржавчина на порогах": r"ржав|рыжик|порог|гнил|корроз",
    "Не работает кондиционер": r"кондиц|кондей|климат",
    "Трещина на лобовом стекле": r"лобов|трещин|стекл",
    "Горит Check Engine": r"check|чек|ошибк|лампочк",
    "Проблемы с коробкой передач": r"коробк|акпп|мкпп|кпп|пинк|вариатор",
    "Битая фара": r"фар[аеуы]",
    "Изношена резина": r"резин|шин[аыу]|покрышк|протектор",
    "Садится аккумулятор": r"аккум|акб|садит|разряж|утечк",
    "Не заряжает генератор": r"генерат|заряд",
    "Плохая масса": r"масс[аыу]|электрик|мерца|глюч",
    "Сгорел предохранитель": r"предохран|стеклоподъ|не гор\w* фар",
    "Не заводится": r"не завод|не запуска|не схватыва",
}
LIE_RE = re.compile(r"не бит|не краш|небит|некраш|без дефект|без вложений|вложений не|идеальн|всё исправн|все исправн|без косяк|родной пробег|пробег родной")


def disclosure(message, defects):
    """Какие из настоящих дефектов игрок назвал сам и не соврал ли он."""
    text = message.lower().replace("ё", "е")
    said = [d for d in defects if d in DEFECT_WORDS and re.search(DEFECT_WORDS[d], text)]
    return said, bool(LIE_RE.search(text))


# ---------------------------------------------------------
# ОТЗЫВЫ ИГРОКУ
# ---------------------------------------------------------

def _clamp_stars(x):
    return int(max(1, min(5, round(x))))


def _low(s):
    return s[0].lower() + s[1:] if s else s


def review_after_sale(buyer_name, car_name, missed, disclosed, lied, mood, overpay):
    """Отзыв покупателя игроку-продавцу."""
    stars = 5.0
    tags, parts = [], []
    if missed:
        stars -= 1.6 * len(missed)
        tags.append("Скрыл дефекты")
        found = ", ".join(_low(d) for d in missed[:2])
        parts.append(random.choice([
            f"Через пару дней вылезло: {found}. Продавец промолчал.",
            f"Дома обнаружил: {found}. В чате ни слова об этом не было.",
            f"После покупки всплыло: {found}. Неприятно, мог бы и сказать.",
        ]))
        if lied:
            stars -= 0.7
            parts.append("А в переписке уверял, что машина без проблем.")
    elif disclosed:
        stars += 0.3
        tags.append("Честно о дефектах")
        parts.append(random.choice([
            f"Сам рассказал про {_low(disclosed[0])}, цену с учётом этого сбросил. Уважаю.",
            "Про все минусы предупредил заранее, сюрпризов не было.",
            "Честно сказал, что надо доделать. Машина ровно такая, как описал.",
        ]))
    else:
        tags.append("Машина как в описании")
        parts.append(random.choice([
            "Машина ровно как в объявлении, всё работает.",
            f"{car_name} в хорошем состоянии, никаких сюрпризов.",
            "Проверил на подъёмнике — всё чисто. Спасибо!",
        ]))
    if mood <= -2:
        stars -= 1.2
        tags.append("Грубил")
        parts.append("Общался грубо, неприятный осадок.")
    elif mood < 0:
        stars -= 0.5
        tags.append("Грубил")
        parts.append("Мог бы общаться повежливее.")
    else:
        tags.append("Вежливый")
    if overpay > 1.12:
        stars -= 0.5
        tags.append("Завысил цену")
        parts.append("Цена, честно говоря, выше рынка.")
    return _clamp_stars(stars), tags, " ".join(parts)


def review_after_buy(seller_name, car_name, mood, discount, pushes=0):
    """Отзыв продавца игроку-покупателю."""
    stars = 5.0
    tags, parts = [], []
    if mood <= -2:
        stars -= 2
        tags.append("Грубил")
        parts.append(random.choice(["Хамил весь торг. Продал только потому, что деньги нужны.",
                                    "Неприятный покупатель, разговаривал свысока."]))
    elif mood < 0:
        stars -= 1
        tags.append("Грубил")
        parts.append("Торговался резковато, но в итоге договорились.")
    else:
        tags.append("Вежливый")
        parts.append(random.choice(["Вежливый покупатель, приятно иметь дело.",
                                    "Приехал вовремя, всё посмотрел, общался нормально.",
                                    "Адекватный, без лишних вопросов."]))
    if pushes >= 2:
        # Только если продавец сам заметил в чате, что ты слишком много просишь скинуть.
        stars -= 0.6
        tags.append("Жёстко торговался")
        parts.append("Скидку выбил приличную, торговался до последнего." if mood >= 0 else "Скидку выбил приличную.")
    else:
        tags.append("Быстро рассчитался")
        parts.append("Деньги отдал сразу.")
    return _clamp_stars(stars), tags, " ".join(parts)


def add_player_review(conn, player_id, author, role, stars, tags, text, deal, car_id, delay_minutes):
    # Отзыв оставляют не все: примерно три из четырёх.
    if random.random() > 0.75:
        return
    vis = datetime.now(timezone.utc) + timedelta(minutes=delay_minutes)
    conn.execute("""
        INSERT INTO reviews (target_kind, target_id, author_name, role, stars, tags, text, deal, car_id, visible_at)
        VALUES ('player', %s, %s, %s, %s, %s, %s, %s, %s, %s)
    """, (player_id, author, role, stars, json.dumps(tags, ensure_ascii=False), text, deal, car_id, vis))


RATING_SQL = """
    SELECT COUNT(*) AS n, COALESCE(AVG(stars), 0) AS avg,
           COALESCE(AVG(stars) FILTER (WHERE role='buyer'), 0) AS as_seller,
           COUNT(*) FILTER (WHERE role='buyer') AS n_seller,
           COALESCE(AVG(stars) FILTER (WHERE role='seller'), 0) AS as_buyer,
           COUNT(*) FILTER (WHERE role='seller') AS n_buyer
    FROM reviews WHERE target_kind='player' AND target_id=%(p)s AND visible_at <= NOW()"""


@per_tx("reviews")
def player_rating(conn, player_id):
    return rating_view(conn.execute(RATING_SQL, {"p": player_id}).fetchone())


def rating_view(r):
    n = int(r["n"])
    # Для влияния на рынок новичок стартует с нейтральных 4,5.
    effective = (float(r["avg"]) * n + 4.5 * 3) / (n + 3)
    return {
        "rating": round(float(r["avg"]), 1) if n else None,
        "count": n,
        "as_seller": round(float(r["as_seller"]), 1) if int(r["n_seller"]) else None,
        "as_buyer": round(float(r["as_buyer"]), 1) if int(r["n_buyer"]) else None,
        "effective": round(effective, 2),
    }


def market_effect(effective):
    """Множитель шанса, что покупатель напишет, и множитель его предложения."""
    if effective >= 4.7:
        return 1.2, 1.02
    if effective >= 4.3:
        return 1.0, 1.0
    if effective >= 3.8:
        return 0.8, 0.98
    if effective >= 3.0:
        return 0.55, 0.96
    return 0.35, 0.94


def effect_text(effective):
    chance, offer = market_effect(effective)
    pct = round((chance - 1) * 100)
    return {
        "chance": pct,
        "offer": round((offer - 1) * 100),
        "agree": int(round(min(95, max(30, 50 + (effective - 3) * 20)))),
    }


def tags_count(rows):
    out = {}
    for r in rows:
        for t in json.loads(r["tags"] or "[]"):
            out[t] = out.get(t, 0) + 1
    return dict(sorted(out.items(), key=lambda kv: -kv[1]))


def deliver(conn, player_id, notify):
    """Отзывы с отложенной датой: когда «пришли», показываем уведомление."""
    rows = conn.execute("""
        UPDATE reviews SET notified=1
        WHERE target_kind='player' AND target_id=%s AND notified=0 AND visible_at <= NOW()
        RETURNING author_name, stars, deal
    """, (player_id,)).fetchall()
    for r in rows:
        stars = "★" * int(r["stars"]) + "☆" * (5 - int(r["stars"]))
        verb = "оставила" if haggle.is_female(r["author_name"]) else "оставил"
        notify(conn, player_id, f"{r['author_name']} {verb} тебе отзыв {stars} · {r['deal']}")
