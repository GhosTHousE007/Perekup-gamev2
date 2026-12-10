import os
import re
import json
import hmac
import time
import uuid
import hashlib
import threading
import random
import urllib.request
import urllib.error
import urllib.parse
import ssl

from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from urllib.parse import parse_qsl

import psycopg
from psycopg.rows import dict_row

from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
BOT_TOKEN = os.getenv("BOT_TOKEN", "")

GIGACHAT_AUTH_KEY = os.getenv("GIGACHAT_AUTH_KEY", "").strip()
GIGACHAT_MODEL = os.getenv("GIGACHAT_MODEL", "GigaChat-2-Max")

CHANNEL_USERNAME = "@perekupappgame"
CHANNEL_URL = "https://t.me/perekupappgame"

GIGACHAT_TOKEN_URL = "https://ngw.devices.sberbank.ru:9443/api/v2/oauth"
GIGACHAT_CHAT_URL = "https://api.giga.chat/v1/chat/completions"

_gigachat_access_token = None
_gigachat_token_expires_at = 0
_gigachat_token_lock = threading.Lock()

app = FastAPI(title="ПЕРЕКУП")

# ---------------------------------------------------------
# DATABASE
# ---------------------------------------------------------

@contextmanager
def db():
    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL не задан в Render")

    conn = psycopg.connect(
        DATABASE_URL,
        row_factory=dict_row,
        connect_timeout=15
    )

    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def columns(conn, table):
    rows = conn.execute("""
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema='public' AND table_name=%s
    """, (table,)).fetchall()

    return {row["column_name"] for row in rows}


def add_column(conn, table, name, definition):
    if name not in columns(conn, table):
        conn.execute(
            f"ALTER TABLE {table} ADD COLUMN {name} {definition}"
        )


def now():
    return datetime.now(timezone.utc).isoformat()


def parse_datetime(value):
    if not value:
        return None

    try:
        result = datetime.fromisoformat(
            str(value).replace("Z", "+00:00")
        )

        if result.tzinfo is None:
            result = result.replace(tzinfo=timezone.utc)

        return result.astimezone(timezone.utc)

    except (ValueError, TypeError):
        return None


def get_car(conn, car_id):
    return conn.execute(
        "SELECT * FROM cars WHERE id=%s",
        (car_id,)
    ).fetchone()


def get_listing(conn, listing_id, player_id=None):
    query = """
        SELECT sl.*, c.name, c.year, c.mileage, c.condition,
               c.description, c.owner_id, c.status, c.image_url
        FROM sale_listings sl
        JOIN cars c ON c.id=sl.car_id
        WHERE sl.id=%s AND sl.active=1
    """

    args = [listing_id]

    if player_id is not None:
        query += " AND sl.player_id=%s"
        args.append(player_id)

    return conn.execute(query, args).fetchone()


def add_notification(conn, player_id, message):
    conn.execute("""
        INSERT INTO notifications (player_id, message, created_at, is_read)
        VALUES (%s, %s, %s, 0)
    """, (player_id, message, now()))


def xp_reward(conn, player_id, amount):
    conn.execute(
        "UPDATE players SET xp=xp+%s WHERE id=%s",
        (amount, player_id)
    )

    player = conn.execute(
        "SELECT xp, level FROM players WHERE id=%s",
        (player_id,)
    ).fetchone()

    xp = player["xp"]
    level = player["level"]

    while xp >= level * 500:
        xp -= level * 500
        level += 1

    conn.execute(
        "UPDATE players SET xp=%s, level=%s WHERE id=%s",
        (xp, level, player_id)
    )


# ---------------------------------------------------------
# NPC CAR CATALOG
# ---------------------------------------------------------

# Фотографии используются как URL.
# Если изображение временно недоступно, приложение может
# показать свой стандартный фон карточки автомобиля.

NPC_CARS = [
    (
        "ВАЗ 2114", 2008, 185000, "Уставшее",
        145000, 110000,
        "Есть мелкие недочёты по кузову. На ходу.",
        "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7"
    ),
    (
        "BMW 3 серии", 2012, 210000, "Хорошее",
        780000, 680000,
        "Нужна небольшая косметика. Двигатель работает ровно.",
        "https://images.unsplash.com/photo-1555215695-3004980ad54e"
    ),
    (
        "Volkswagen Passat", 2015, 165000, "Хорошее",
        950000, 830000,
        "Семейный автомобиль, есть история обслуживания.",
        "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2"
    ),
    (
        "Toyota Camry", 2014, 190000, "Отличное",
        1450000, 1300000,
        "Ухоженный автомобиль, без серьёзных вложений.",
        "https://images.unsplash.com/photo-1621007947382-bb3c3994e3fb"
    ),
    (
        "Kia Rio", 2017, 120000, "Хорошее",
        850000, 740000,
        "Экономичный автомобиль для города.",
        "https://images.unsplash.com/photo-1503376780353-7e6692767b70"
    ),
    (
        "Mercedes-Benz E-Class", 2011, 230000, "Среднее",
        1100000, 920000,
        "Есть вопросы по подвеске, торг у капота.",
        "https://images.unsplash.com/photo-1618843479313-40f8afb4b4d8"
    ),
    (
        "Hyundai Solaris", 2016, 145000, "Хорошее",
        780000, 690000,
        "Надёжный городской автомобиль. Есть небольшие следы эксплуатации.",
        "https://images.unsplash.com/photo-1502877338535-766e1452684a"
    ),
    (
        "Renault Logan", 2014, 175000, "Среднее",
        520000, 440000,
        "Рабочая машина. По кузову есть небольшие дефекты.",
        "https://images.unsplash.com/photo-1485291571150-772bcfc10da5"
    ),
    (
        "Ford Focus", 2013, 160000, "Хорошее",
        690000, 590000,
        "Комфортный автомобиль. Двигатель и коробка работают нормально.",
        "https://images.unsplash.com/photo-1494976388531-d1058494cdd8"
    ),
    (
        "Skoda Octavia", 2016, 155000, "Хорошее",
        1050000, 920000,
        "Практичный автомобиль с вместительным багажником.",
        "https://images.unsplash.com/photo-1541899481282-d53bffe3c35d"
    ),
    (
        "Nissan Almera", 2015, 170000, "Среднее",
        590000, 490000,
        "Есть косметические недостатки. На ходу каждый день.",
        "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7"
    ),
    (
        "Chevrolet Cruze", 2013, 180000, "Хорошее",
        650000, 550000,
        "Салон в хорошем состоянии. Небольшой торг у автомобиля.",
        "https://images.unsplash.com/photo-1503736334956-4c8f8e92946d"
    ),
    (
        "LADA Granta", 2019, 85000, "Отличное",
        720000, 650000,
        "Небольшой пробег. Бережная эксплуатация.",
        "https://images.unsplash.com/photo-1493238792000-8113da705763"
    ),
    (
        "LADA Vesta", 2018, 110000, "Хорошее",
        890000, 790000,
        "Комплектация с кондиционером. Машина обслуживалась.",
        "https://images.unsplash.com/photo-1503376780353-7e6692767b70"
    ),
    (
        "Mazda 6", 2014, 175000, "Хорошее",
        1250000, 1100000,
        "Внешне выглядит достойно. Есть пара небольших царапин.",
        "https://images.unsplash.com/photo-1552519507-da3b142c6e3d"
    ),
    (
        "Honda Civic", 2012, 195000, "Хорошее",
        850000, 740000,
        "Технически исправна. Есть возрастные следы эксплуатации.",
        "https://images.unsplash.com/photo-1502877338535-766e1452684a"
    ),
    (
        "Honda Accord", 2013, 185000, "Отличное",
        1350000, 1200000,
        "Ухоженный автомобиль. Двигатель работает ровно.",
        "https://images.unsplash.com/photo-1552519507-da3b142c6e3d"
    ),
    (
        "Toyota Corolla", 2016, 140000, "Хорошее",
        1150000, 1020000,
        "Надёжный автомобиль для повседневной езды.",
        "https://images.unsplash.com/photo-1621007947382-bb3c3994e3fb"
    ),
    (
        "Toyota RAV4", 2015, 165000, "Хорошее",
        1850000, 1650000,
        "Кроссовер в хорошем состоянии. Полный комплект документов.",
        "https://images.unsplash.com/photo-1519641471654-76ce0107ad1b"
    ),
    (
        "Nissan Qashqai", 2016, 150000, "Хорошее",
        1450000, 1280000,
        "Городской кроссовер. Салон чистый, кузов без серьёзных повреждений.",
        "https://images.unsplash.com/photo-1519641471654-76ce0107ad1b"
    ),
    (
        "Mitsubishi Lancer", 2011, 205000, "Среднее",
        620000, 510000,
        "Есть вопросы по лакокрасочному покрытию. Торг уместен.",
        "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7"
    ),
    (
        "Mitsubishi Outlander", 2014, 190000, "Хорошее",
        1350000, 1180000,
        "Просторный кроссовер. Подвеска обслужена.",
        "https://images.unsplash.com/photo-1519641471654-76ce0107ad1b"
    ),
    (
        "Audi A4", 2013, 180000, "Хорошее",
        1100000, 950000,
        "Автомобиль в достойном состоянии. Есть небольшие нюансы.",
        "https://images.unsplash.com/photo-1606664515524-ed2f786a0bd6"
    ),
    (
        "Audi A6", 2012, 215000, "Среднее",
        1250000, 1050000,
        "Комфортный автомобиль. Требуется внимание к подвеске.",
        "https://images.unsplash.com/photo-1606664515524-ed2f786a0bd6"
    ),
    (
        "Mercedes-Benz C-Class", 2014, 165000, "Хорошее",
        1450000, 1280000,
        "Автомобиль ухоженный. Салон в хорошем состоянии.",
        "https://images.unsplash.com/photo-1618843479313-40f8afb4b4d8"
    ),
    (
        "BMW 5 серии", 2013, 190000, "Хорошее",
        1550000, 1370000,
        "Динамичный автомобиль. Есть небольшие косметические дефекты.",
        "https://images.unsplash.com/photo-1555215695-3004980ad54e"
    ),
    (
        "Volkswagen Polo", 2018, 95000, "Отличное",
        950000, 850000,
        "Экономичный автомобиль с небольшим пробегом.",
        "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2"
    ),
    (
        "Hyundai Creta", 2019, 90000, "Хорошее",
        1550000, 1380000,
        "Популярный кроссовер. Обслуживание проводилось вовремя.",
        "https://images.unsplash.com/photo-1519641471654-76ce0107ad1b"
    ),
    (
        "Kia Sportage", 2017, 125000, "Хорошее",
        1650000, 1450000,
        "Семейный кроссовер. Есть комплект зимней резины.",
        "https://images.unsplash.com/photo-1519641471654-76ce0107ad1b"
    ),
    (
        "Lexus RX", 2013, 175000, "Отличное",
        2250000, 2000000,
        "Премиальный кроссовер. Состояние соответствует пробегу.",
        "https://images.unsplash.com/photo-1519641471654-76ce0107ad1b"
    ),
]


def seed_npc_cars(conn):
    sellers = [
        "Сергей",
        "Андрей",
        "Виктор",
        "Дмитрий",
        "Игорь",
        "Максим",
        "Александр",
        "Евгений",
        "Олег",
        "Николай",
        "Михаил",
        "Роман"
    ]

    for index, car in enumerate(NPC_CARS):
        (
            name,
            year,
            mileage,
            condition,
            price,
            minimum,
            description,
            image_url
        ) = car

        exists = conn.execute("""
            SELECT id
            FROM cars
            WHERE owner_id IS NULL
              AND name=%s
              AND year=%s
              AND status='market'
            LIMIT 1
        """, (
            name,
            year
        )).fetchone()

        if exists:
            # Обновляем фотографию у уже существующих NPC,
            # не затрагивая их цену и состояние.
            conn.execute("""
                UPDATE cars
                SET image_url=%s
                WHERE id=%s
                  AND (image_url IS NULL OR image_url='')
            """, (
                image_url,
                exists["id"]
            ))

            continue

        conn.execute("""
            INSERT INTO cars
            (
                owner_id,
                name,
                year,
                mileage,
                condition,
                price,
                min_price,
                status,
                seller_name,
                description,
                image_url
            )
            VALUES (
                NULL, %s, %s, %s, %s, %s, %s,
                'market', %s, %s, %s
            )
        """, (
            name,
            year,
            mileage,
            condition,
            price,
            minimum,
            sellers[index % len(sellers)],
            description,
            image_url
        ))


# ---------------------------------------------------------
# DATABASE INITIALIZATION
# ---------------------------------------------------------

def init_db():
    with db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS players (
                id BIGINT PRIMARY KEY,
                balance BIGINT NOT NULL DEFAULT 1000000,
                level INTEGER NOT NULL DEFAULT 1,
                xp INTEGER NOT NULL DEFAULT 0
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS cars (
                id BIGSERIAL PRIMARY KEY,
                owner_id BIGINT,
                name TEXT NOT NULL,
                year INTEGER DEFAULT 2015,
                mileage INTEGER DEFAULT 150000,
                condition TEXT DEFAULT 'Хорошее',
                price BIGINT NOT NULL DEFAULT 300000,
                min_price BIGINT NOT NULL DEFAULT 250000,
                status TEXT NOT NULL DEFAULT 'market',
                seller_name TEXT DEFAULT 'Автосалон',
                description TEXT DEFAULT '',
                image_url TEXT DEFAULT ''
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS car_negotiations (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                car_id BIGINT NOT NULL,
                current_price BIGINT NOT NULL,
                original_price BIGINT NOT NULL,
                inspected INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT,
                UNIQUE(player_id, car_id)
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS chat_messages (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                car_id BIGINT NOT NULL,
                sender TEXT NOT NULL,
                message TEXT NOT NULL,
                created_at TEXT
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS sale_listings (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                car_id BIGINT NOT NULL,
                price BIGINT NOT NULL,
                created_at TEXT,
                views INTEGER NOT NULL DEFAULT 0,
                favorites INTEGER NOT NULL DEFAULT 0,
                active INTEGER NOT NULL DEFAULT 1
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS favorites (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                car_id BIGINT NOT NULL,
                created_at TEXT,
                UNIQUE(player_id, car_id)
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS buyer_chats (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                listing_id BIGINT NOT NULL,
                buyer_name TEXT NOT NULL,
                budget BIGINT NOT NULL,
                offer BIGINT NOT NULL,
                inspected INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT,
                pending_offer BIGINT,
                buyer_accepted INTEGER NOT NULL DEFAULT 0,
                inspection_result TEXT NOT NULL DEFAULT 'pending',
                last_read_message_id BIGINT NOT NULL DEFAULT 0
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS buyer_chat_messages (
                id BIGSERIAL PRIMARY KEY,
                chat_id BIGINT NOT NULL,
                sender TEXT NOT NULL,
                message TEXT NOT NULL,
                created_at TEXT
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS notifications (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                message TEXT NOT NULL,
                created_at TEXT,
                is_read INTEGER NOT NULL DEFAULT 0
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS purchase_requests (
                id BIGSERIAL PRIMARY KEY,
                buyer_name TEXT NOT NULL,
                car_name TEXT NOT NULL,
                budget BIGINT NOT NULL,
                description TEXT DEFAULT ''
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS player_activity (
                player_id BIGINT PRIMARY KEY,
                processed_at TIMESTAMPTZ NOT NULL
            )
        """)

        add_column(conn, "players", "level", "INTEGER NOT NULL DEFAULT 1")
        add_column(conn, "players", "xp", "INTEGER NOT NULL DEFAULT 0")

        for name, definition in [
            ("year", "INTEGER DEFAULT 2015"),
            ("mileage", "INTEGER DEFAULT 150000"),
            ("condition", "TEXT DEFAULT 'Хорошее'"),
            ("min_price", "BIGINT DEFAULT 250000"),
            ("status", "TEXT DEFAULT 'market'"),
            ("seller_name", "TEXT DEFAULT 'Автосалон'"),
            ("description", "TEXT DEFAULT ''"),
            ("image_url", "TEXT DEFAULT ''"),
        ]:
            add_column(conn, "cars", name, definition)

        for name, definition in [
            ("views", "INTEGER NOT NULL DEFAULT 0"),
            ("favorites", "INTEGER NOT NULL DEFAULT 0"),
            ("active", "INTEGER NOT NULL DEFAULT 1"),
            ("created_at", "TEXT"),
            ("next_activity_at", "TIMESTAMPTZ"),
            ("next_views_at", "TIMESTAMPTZ"),
            ("next_buyer_at", "TIMESTAMPTZ"),
        ]:
            add_column(conn, "sale_listings", name, definition)

        for name, definition in [
            ("inspected", "INTEGER NOT NULL DEFAULT 0"),
            ("status", "TEXT NOT NULL DEFAULT 'active'"),
            ("pending_offer", "BIGINT"),
            ("buyer_accepted", "INTEGER NOT NULL DEFAULT 0"),
            ("inspection_result", "TEXT NOT NULL DEFAULT 'pending'"),
            ("last_read_message_id", "BIGINT NOT NULL DEFAULT 0"),
        ]:
            add_column(conn, "buyer_chats", name, definition)

        for name, definition in [
            ("current_price", "BIGINT NOT NULL DEFAULT 0"),
            ("original_price", "BIGINT NOT NULL DEFAULT 0"),
            ("inspected", "INTEGER NOT NULL DEFAULT 0"),
            ("updated_at", "TEXT"),
        ]:
            add_column(conn, "car_negotiations", name, definition)

        add_column(conn, "chat_messages", "created_at", "TEXT")
        add_column(conn, "buyer_chat_messages", "created_at", "TEXT")

        add_column(
            conn,
            "player_activity",
            "online_until",
            "TIMESTAMPTZ"
        )

        # Добавляем недостающие автомобили в существующую базу.
        # Уже имеющиеся машины и автомобили игроков не удаляются.
        seed_npc_cars(conn)

        request_count = conn.execute(
            "SELECT COUNT(*) AS n FROM purchase_requests"
        ).fetchone()["n"]

        if request_count == 0:
            requests = [
                (
                    "Алексей",
                    "Toyota Camry",
                    1500000,
                    "Ищу ухоженную Camry без серьёзных ДТП."
                ),
                (
                    "Павел",
                    "BMW 3 серии",
                    900000,
                    "Рассмотрю варианты с торгом."
                ),
                (
                    "Денис",
                    "Kia Rio",
                    900000,
                    "Нужна машина на каждый день."
                ),
                (
                    "Михаил",
                    "Volkswagen Passat",
                    1000000,
                    "Интересует Passat в хорошем состоянии."
                ),
                (
                    "Роман",
                    "Любой автомобиль",
                    700000,
                    "Рассмотрю разные варианты до моего бюджета."
                ),
            ]

            with conn.cursor() as cur:
                cur.executemany("""
                    INSERT INTO purchase_requests
                    (buyer_name, car_name, budget, description)
                    VALUES (%s, %s, %s, %s)
                """, requests)


# ---------------------------------------------------------
# LIVE ACTIVITY
# ---------------------------------------------------------

BUYER_PROFILES = [
    {"name": "Алексей", "factor": 1.05},
    {"name": "Павел", "factor": 0.98},
    {"name": "Денис", "factor": 0.92},
    {"name": "Михаил", "factor": 0.88},
    {"name": "Роман", "factor": 0.82},
]

MARKET_WORKER_INTERVAL = 5
ONLINE_TTL_SECONDS = 20

_market_worker_stop = threading.Event()
_market_worker_thread = None


def create_live_buyer(conn, listing, profile, event_time):
    existing = conn.execute("""
        SELECT id
        FROM buyer_chats
        WHERE listing_id=%s
          AND player_id=%s
          AND buyer_name=%s
    """, (
        listing["id"],
        listing["player_id"],
        profile["name"]
    )).fetchone()

    if existing:
        return False

    price = int(listing["price"])
    budget = max(1, int(price * profile["factor"]))
    offer = min(budget, int(price * 0.94))

    chat_id = conn.execute("""
        INSERT INTO buyer_chats
        (player_id, listing_id, buyer_name, budget, offer,
         inspected, status, created_at)
        VALUES (%s, %s, %s, %s, %s, 0, 'active', %s)
        RETURNING id
    """, (
        listing["player_id"],
        listing["id"],
        profile["name"],
        budget,
        offer,
        event_time.isoformat()
    )).fetchone()["id"]

    formatted = f"{offer:,}".replace(",", " ")

    first_messages = [
        f"Здравствуйте! Увидел ваше объявление о продаже автомобиля. Могу предложить {formatted} ₽. Машина ещё продаётся?",
        f"Добрый день! Заинтересовал ваш автомобиль. Готов обсудить цену, моё предложение — {formatted} ₽.",
        f"Здравствуйте! Рассматриваю вашу машину. По цене {formatted} ₽ готовы разговаривать?",
    ]

    seed = int(hashlib.sha256(
        f"{listing['player_id']}:{listing['id']}:{profile['name']}".encode()
    ).hexdigest()[:12], 16)

    message = random.Random(seed).choice(first_messages)

    conn.execute("""
        INSERT INTO buyer_chat_messages
        (chat_id, sender, message, created_at)
        VALUES (%s, 'buyer', %s, %s)
    """, (
        chat_id,
        message,
        event_time.isoformat()
    ))

    add_notification(
        conn,
        listing["player_id"],
        f"{profile['name']} заинтересовался автомобилем {listing['name']} и написал вам"
    )

    return True


def process_live_activity(conn, player_id):
    """
    Независимая активность объявлений.

    Просмотры:
    - каждые 15–20 секунд;
    - за событие добавляется 1–4 просмотра;
    - вероятность избранного 25%.

    Покупатели:
    - каждые 30–60 секунд;
    - максимум 5 разных покупателей на объявление.

    Активность работает только пока игрок онлайн.
    Офлайн-события не накапливаются.
    """

    current_time = datetime.now(timezone.utc)

    listings = conn.execute("""
        SELECT sl.*, c.name, c.year, c.mileage, c.condition
        FROM sale_listings sl
        JOIN cars c ON c.id=sl.car_id
        WHERE sl.player_id=%s
          AND sl.active=1
        ORDER BY sl.id
        FOR UPDATE OF sl
    """, (player_id,)).fetchall()

    for listing in listings:
        listing_id = listing["id"]

        next_views = parse_datetime(
            listing["next_views_at"]
        )

        if (
            next_views is None
            or next_views < current_time - timedelta(minutes=5)
        ):
            next_views = current_time + timedelta(
                seconds=random.randint(15, 20)
            )

            conn.execute("""
                UPDATE sale_listings
                SET next_views_at=%s
                WHERE id=%s
            """, (
                next_views,
                listing_id
            ))

        elif next_views <= current_time:
            views_added = random.randint(1, 4)
            favorite_added = random.random() < 0.25

            conn.execute("""
                UPDATE sale_listings
                SET views=views+%s,
                    favorites=favorites+%s
                WHERE id=%s
                  AND active=1
            """, (
                views_added,
                1 if favorite_added else 0,
                listing_id
            ))

            if favorite_added:
                add_notification(
                    conn,
                    player_id,
                    f"Кому-то понравилось ваше объявление: {listing['name']}"
                )

            next_views = current_time + timedelta(
                seconds=random.randint(15, 20)
            )

            conn.execute("""
                UPDATE sale_listings
                SET next_views_at=%s
                WHERE id=%s
                  AND active=1
            """, (
                next_views,
                listing_id
            ))

        next_buyer = parse_datetime(
            listing["next_buyer_at"]
        )

        if (
            next_buyer is None
            or next_buyer < current_time - timedelta(minutes=5)
        ):
            next_buyer = current_time + timedelta(
                seconds=random.randint(30, 60)
            )

            conn.execute("""
                UPDATE sale_listings
                SET next_buyer_at=%s
                WHERE id=%s
            """, (
                next_buyer,
                listing_id
            ))

        elif next_buyer <= current_time:
            existing_names = {
                row["buyer_name"]
                for row in conn.execute("""
                    SELECT buyer_name
                    FROM buyer_chats
                    WHERE listing_id=%s
                      AND player_id=%s
                """, (
                    listing_id,
                    player_id
                )).fetchall()
            }

            available_profiles = [
                profile
                for profile in BUYER_PROFILES
                if profile["name"] not in existing_names
            ]

            if available_profiles:
                profile = random.choice(available_profiles)

                create_live_buyer(
                    conn,
                    listing,
                    profile,
                    current_time
                )

                next_buyer = current_time + timedelta(
                    seconds=random.randint(30, 60)
                )

                conn.execute("""
                    UPDATE sale_listings
                    SET next_buyer_at=%s
                    WHERE id=%s
                      AND active=1
                """, (
                    next_buyer,
                    listing_id
                ))

            else:
                conn.execute("""
                    UPDATE sale_listings
                    SET next_buyer_at=NULL
                    WHERE id=%s
                """, (listing_id,))

    conn.execute("""
        UPDATE player_activity
        SET processed_at=%s
        WHERE player_id=%s
    """, (
        current_time,
        player_id
    ))


def market_worker_loop():
    print(
        "[LIVE MARKET WORKER] Фоновая обработка запущена"
    )

    while not _market_worker_stop.is_set():
        try:
            with db() as conn:
                online_players = conn.execute("""
                    SELECT player_id
                    FROM player_activity
                    WHERE online_until > NOW()
                    ORDER BY player_id
                """).fetchall()

            for item in online_players:
                if _market_worker_stop.is_set():
                    break

                player_id = item["player_id"]

                try:
                    with db() as conn:
                        activity = conn.execute("""
                            SELECT online_until
                            FROM player_activity
                            WHERE player_id=%s
                            FOR UPDATE
                        """, (player_id,)).fetchone()

                        current_time = datetime.now(timezone.utc)

                        if (
                            not activity
                            or not activity["online_until"]
                            or activity["online_until"] <= current_time
                        ):
                            continue

                        process_live_activity(
                            conn,
                            player_id
                        )

                except Exception as error:
                    print(
                        f"[MARKET WORKER PLAYER ERROR] "
                        f"player={player_id}; "
                        f"{type(error).__name__}: {error}"
                    )

        except Exception as error:
            print(
                f"[MARKET WORKER ERROR] "
                f"{type(error).__name__}: {error}"
            )

        _market_worker_stop.wait(MARKET_WORKER_INTERVAL)


def start_market_worker():
    global _market_worker_thread

    if (
        _market_worker_thread
        and _market_worker_thread.is_alive()
    ):
        return

    _market_worker_stop.clear()

    _market_worker_thread = threading.Thread(
        target=market_worker_loop,
        daemon=True,
        name="market-activity-worker"
    )

    _market_worker_thread.start()


def stop_market_worker():
    _market_worker_stop.set()


# ---------------------------------------------------------
# TELEGRAM AUTH
# ---------------------------------------------------------

def get_player_id(init_data: str | None):
    if not BOT_TOKEN:
        return 1

    if not init_data:
        raise HTTPException(401, "Открой игру через Telegram")

    try:
        data = dict(parse_qsl(
            init_data,
            keep_blank_values=True
        ))

        received_hash = data.pop("hash", None)

        if not received_hash:
            raise ValueError("Нет hash")

        check_string = "\n".join(
            f"{key}={value}"
            for key, value in sorted(data.items())
        )

        secret_key = hmac.new(
            b"WebAppData",
            BOT_TOKEN.encode(),
            hashlib.sha256
        ).digest()

        calculated_hash = hmac.new(
            secret_key,
            check_string.encode(),
            hashlib.sha256
        ).hexdigest()

        if not hmac.compare_digest(
            calculated_hash,
            received_hash
        ):
            raise ValueError("Неверная подпись")

        auth_date = int(data.get("auth_date", "0"))

        if time.time() - auth_date > 86400:
            raise ValueError("Срок авторизации истёк")

        user = json.loads(data["user"])

        return int(user["id"])

    except Exception:
        raise HTTPException(
            401,
            "Не удалось проверить Telegram"
        )


def is_channel_subscribed(user_id):
    if not BOT_TOKEN:
        raise RuntimeError("BOT_TOKEN не задан в Render")

    query = urllib.parse.urlencode({
        "chat_id": CHANNEL_USERNAME,
        "user_id": user_id
    })

    url = (
        f"https://api.telegram.org/bot{BOT_TOKEN}/"
        f"getChatMember?{query}"
    )

    request = urllib.request.Request(
        url,
        headers={
            "Accept": "application/json",
            "User-Agent": "PerekupGame/1.0"
        },
        method="GET"
    )

    try:
        with urllib.request.urlopen(
            request,
            timeout=15,
            context=ssl.create_default_context()
        ) as response:
            result = json.loads(
                response.read().decode("utf-8")
            )

    except urllib.error.HTTPError as error:
        print(
            f"[SUBSCRIPTION HTTP ERROR] status={error.code}"
        )

        raise RuntimeError(
            "Telegram не смог проверить подписку"
        )

    except urllib.error.URLError as error:
        print(
            f"[SUBSCRIPTION CONNECTION ERROR] {type(error).__name__}"
        )

        raise RuntimeError(
            "Не удалось связаться с Telegram"
        )

    if not result.get("ok"):
        print(
            "[SUBSCRIPTION TELEGRAM ERROR] "
            f"{str(result.get('description', ''))[:300]}"
        )

        raise RuntimeError(
            "Telegram вернул ошибку проверки подписки"
        )

    member = result.get("result") or {}
    status = member.get("status")

    if status in ("creator", "administrator", "member"):
        return True

    if (
        status == "restricted"
        and member.get("is_member") is True
    ):
        return True

    return False


def player_id_from_header(
    x_telegram_init_data: str | None
):
    player_id = get_player_id(
        x_telegram_init_data
    )

    try:
        subscribed = is_channel_subscribed(
            player_id
        )

    except Exception as error:
        print(
            f"[SUBSCRIPTION CHECK ERROR] "
            f"{type(error).__name__}: {error}"
        )

        raise HTTPException(
            503,
            "Не удалось проверить подписку. Попробуй ещё раз."
        )

    if not subscribed:
        raise HTTPException(
            403,
            "Для входа в игру подпишись на канал @perekupappgame"
        )

    with db() as conn:
        conn.execute("""
            INSERT INTO players (id)
            VALUES (%s)
            ON CONFLICT (id) DO NOTHING
        """, (player_id,))

    return player_id


@app.get("/api/subscription")
def api_subscription(
    x_telegram_init_data: str | None = Header(default=None)
):
    player_id = get_player_id(
        x_telegram_init_data
    )

    try:
        subscribed = is_channel_subscribed(
            player_id
        )

    except Exception as error:
        print(
            f"[SUBSCRIPTION API ERROR] "
            f"{type(error).__name__}: {error}"
        )

        raise HTTPException(
            503,
            "Не удалось проверить подписку. Попробуй ещё раз."
        )

    return {
        "subscribed": subscribed,
        "channel_url": CHANNEL_URL
    }


# ---------------------------------------------------------
# HEARTBEAT
# ---------------------------------------------------------

@app.post("/api/heartbeat")
def api_heartbeat(
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = get_player_id(
        x_telegram_init_data
    )

    current_time = datetime.now(timezone.utc)
    online_until = current_time + timedelta(
        seconds=ONLINE_TTL_SECONDS
    )

    with db() as conn:
        conn.execute("""
            INSERT INTO players (id)
            VALUES (%s)
            ON CONFLICT (id) DO NOTHING
        """, (pid,))

        conn.execute("""
            INSERT INTO player_activity
                (player_id, processed_at, online_until)
            VALUES (%s, %s, %s)
            ON CONFLICT (player_id)
            DO UPDATE SET online_until=EXCLUDED.online_until
        """, (
            pid,
            current_time,
            online_until
        ))

    return {
        "ok": True,
        "online": True,
        "online_until": online_until.isoformat()
    }


# ---------------------------------------------------------
# PRICE AND NEGOTIATION HELPERS
# ---------------------------------------------------------

def parse_price(text):
    if not text:
        return None

    value = (
        str(text)
        .lower()
        .replace("\u00a0", " ")
        .replace("ё", "е")
    )

    million_matches = re.findall(
        r"(\d+(?:[.,]\d+)?)\s*(?:млн|миллион(?:а|ов)?)\b",
        value
    )

    if million_matches:
        try:
            result = int(
                float(
                    million_matches[-1].replace(",", ".")
                ) * 1_000_000
            )

            if result > 0:
                return result

        except ValueError:
            pass

    thousand_matches = re.findall(
        r"(\d+(?:[.,]\d+)?)\s*(?:тыс(?:яч)?\.?|тысячи|тысяч)\b",
        value
    )

    if thousand_matches:
        try:
            result = int(
                float(
                    thousand_matches[-1].replace(",", ".")
                ) * 1000
            )

            if result > 0:
                return result

        except ValueError:
            pass

    k_matches = re.findall(
        r"(\d+(?:[.,]\d+)?)\s*к\b",
        value
    )

    if k_matches:
        try:
            result = int(
                float(
                    k_matches[-1].replace(",", ".")
                ) * 1000
            )

            if result > 0:
                return result

        except ValueError:
            pass

    plain_matches = re.findall(
        r"(?<!\d)(\d{1,3}(?:[ \u00a0]\d{3})+|\d{4,9})(?!\d)",
        value
    )

    if plain_matches:
        digits = re.sub(
            r"\D",
            "",
            plain_matches[-1]
        )

        try:
            result = int(digits)

            if result > 0:
                return result

        except ValueError:
            pass

    return None


def buyer_accepts_offer(reply):
    text = (
        str(reply or "")
        .lower()
        .replace("ё", "е")
    )

    negative_phrases = [
        "не согласен",
        "не согласна",
        "не могу согласиться",
        "не устраивает",
        "не подходит",
        "не готов",
        "не готова",
        "не договорились",
        "не получится",
        "выше моего бюджета",
        "слишком дорого",
        "это дорого",
        "не потяну",
        "не могу столько",
        "не могу такую сумму",
    ]

    if any(
        phrase in text
        for phrase in negative_phrases
    ):
        return False

    positive_phrases = [
        "согласен",
        "согласна",
        "договорились",
        "по рукам",
        "устраивает",
        "меня устраивает",
        "беру за",
        "готов купить за",
        "готов взять за",
        "ладно, за",
        "хорошо, за",
        "да, за",
        "окей, за",
        "согласен на",
        "согласна на",
        "принимаю ваше предложение",
        "принимаю предложение",
    ]

    return any(
        phrase in text
        for phrase in positive_phrases
    )


def buyer_counter_offer(
    reply,
    current_offer,
    budget
):
    text = (
        str(reply or "")
        .lower()
        .replace("ё", "е")
    )

    phrases = [
        "могу предложить",
        "предлагаю",
        "подниму до",
        "повышу до",
        "готов дать",
        "готов предложить",
        "моя цена",
        "мое предложение",
        "мое последнее предложение",
        "могу дать",
        "дам за",
        "предлагаю за",
    ]

    if not any(
        phrase in text
        for phrase in phrases
    ):
        return None

    amount = parse_price(text)

    if (
        amount is None
        or amount <= current_offer
        or amount > budget
    ):
        return None

    return amount


def negotiate_price(
    message,
    current_price,
    minimum_price
):
    text = message.lower()
    proposed = parse_price(message)

    if proposed is not None:
        if proposed < minimum_price:
            return current_price, "low"

        if proposed < current_price:
            return proposed, "accepted"

        return current_price, "high"

    bargain_words = [
        "скинь",
        "уступи",
        "дешевле",
        "торг",
        "дорого",
        "меньше",
        "снизь",
        "заберу за"
    ]

    if any(
        word in text
        for word in bargain_words
    ):
        reduction = max(
            1000,
            int(current_price * 0.02)
        )

        return (
            max(minimum_price, current_price - reduction),
            "counter"
        )

    return current_price, "none"


# ---------------------------------------------------------
# GIGACHAT
# ---------------------------------------------------------

def get_gigachat_access_token():
    global _gigachat_access_token
    global _gigachat_token_expires_at

    if not GIGACHAT_AUTH_KEY:
        raise RuntimeError(
            "GIGACHAT_AUTH_KEY не задан в Render"
        )

    with _gigachat_token_lock:
        if (
            _gigachat_access_token
            and time.time() < _gigachat_token_expires_at - 60
        ):
            return _gigachat_access_token

        body = urllib.parse.urlencode({
            "scope": "GIGACHAT_API_PERS"
        }).encode("utf-8")

        request = urllib.request.Request(
            GIGACHAT_TOKEN_URL,
            data=body,
            headers={
                "Authorization": f"Basic {GIGACHAT_AUTH_KEY}",
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
                "RqUID": str(uuid.uuid4()),
                "User-Agent": "PerekupGame/1.0"
            },
            method="POST"
        )

        try:
            with urllib.request.urlopen(
                request,
                timeout=30,
                context=ssl.create_default_context()
            ) as response:
                result = json.loads(
                    response.read().decode("utf-8")
                )

            token = result.get("access_token")

            if not token:
                raise RuntimeError(
                    f"GigaChat не вернул access_token: {result}"
                )

            _gigachat_access_token = token

            _gigachat_token_expires_at = (
                float(result["expires_at"])
                if result.get("expires_at")
                else time.time() + 1700
            )

            print(
                "[GIGACHAT AUTH OK] Access token получен"
            )

            return token

        except urllib.error.HTTPError as error:
            body_text = error.read().decode(
                "utf-8",
                errors="replace"
            )

            print(
                f"[GIGACHAT AUTH HTTP ERROR] "
                f"status={error.code}; body={body_text[:1500]}"
            )

            raise

        except urllib.error.URLError as error:
            print(
                f"[GIGACHAT AUTH CONNECTION ERROR] {error}"
            )

            raise


def get_ai_reply(
    system_prompt,
    history,
    user_message,
    ai_sender="seller",
    fallback=None
):
    if fallback is None:
        fallback = (
            "Понял вас. Машина меня заинтересовала. Расскажите подробнее."
            if ai_sender == "buyer"
            else "Здравствуйте! Машина ещё продаётся. Что вас интересует?"
        )

    if not GIGACHAT_AUTH_KEY:
        print(
            "[AI ERROR] GIGACHAT_AUTH_KEY не задан в Render"
        )

        return fallback

    messages = [
        {
            "role": "system",
            "content": system_prompt
        }
    ]

    for item in history[-14:]:
        sender = item["sender"]
        content = str(item["message"]).strip()

        if content:
            role = (
                "assistant"
                if sender == ai_sender
                else "user"
            )

            messages.append({
                "role": role,
                "content": content
            })

    messages.append({
        "role": "user",
        "content": user_message
    })

    try:
        access_token = get_gigachat_access_token()

        payload = {
            "model": GIGACHAT_MODEL,
            "messages": messages,
            "temperature": 0.85,
            "max_tokens": 350,
            "top_p": 0.9,
            "stream": False
        }

        request = urllib.request.Request(
            GIGACHAT_CHAT_URL,
            data=json.dumps(
                payload,
                ensure_ascii=False
            ).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
                "Accept": "application/json",
                "User-Agent": "PerekupGame/1.0"
            },
            method="POST"
        )

        with urllib.request.urlopen(
            request,
            timeout=60,
            context=ssl.create_default_context()
        ) as response:
            result = json.loads(
                response.read().decode("utf-8")
            )

        reply = (
            result.get("choices", [{}])[0]
            .get("message", {})
            .get("content", "")
        )

        if isinstance(reply, list):
            reply = "".join(
                part.get("text", "")
                for part in reply
                if isinstance(part, dict)
            )

        reply = str(reply).strip()

        if not reply:
            return fallback

        print(
            f"[AI OK] provider=GigaChat, "
            f"model={GIGACHAT_MODEL}, role={ai_sender}"
        )

        return reply[:2000]

    except urllib.error.HTTPError as error:
        body_text = error.read().decode(
            "utf-8",
            errors="replace"
        )

        print(
            f"[GIGACHAT HTTP ERROR] "
            f"status={error.code}; body={body_text[:2000]}"
        )

        return fallback

    except Exception as error:
        print(
            f"[GIGACHAT ERROR] {type(error).__name__}: {error}"
        )

        return fallback
        # ---------------------------------------------------------
# REQUEST MODELS
# ---------------------------------------------------------

class MessageInput(BaseModel):
    message: str


class ListingInput(BaseModel):
    car_id: int
    price: int


class FavoriteInput(BaseModel):
    car_id: int


class DealInput(BaseModel):
    chat_id: int
    action: str


# ---------------------------------------------------------
# STATIC
# ---------------------------------------------------------

@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "Index.html")


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


# ---------------------------------------------------------
# GAME STATE
# ---------------------------------------------------------

@app.get("/api/state")
def api_state(user=Depends(get_current_user)):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, balance, level, xp
                FROM players
                WHERE id = %s
                """,
                (user["id"],)
            )
            player = cur.fetchone()

            cur.execute(
                """
                SELECT
                    id,
                    name,
                    year,
                    mileage,
                    condition,
                    price,
                    min_price,
                    status,
                    seller_name,
                    description,
                    image_url
                FROM cars
                WHERE owner_id = %s
                ORDER BY id DESC
                """,
                (user["id"],)
            )
            garage = cur.fetchall()

    return {
        "balance": player["balance"],
        "level": player["level"],
        "xp": player["xp"],
        "garage": garage
    }


# ---------------------------------------------------------
# MARKET LISTINGS
# ---------------------------------------------------------

@app.get("/api/listings")
def api_listings(
    type: str = "selling",
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:

            if type == "buying":
                cur.execute(
                    """
                    SELECT
                        pr.id,
                        pr.car_name,
                        pr.budget,
                        pr.description,
                        pr.created_at
                    FROM purchase_requests pr
                    ORDER BY pr.created_at DESC
                    """
                )
                return {"listings": cur.fetchall()}

            cur.execute(
                """
                SELECT
                    c.id,
                    c.name,
                    c.year,
                    c.mileage,
                    c.condition,
                    c.price,
                    c.min_price,
                    c.seller_name,
                    c.description,
                    c.image_url,
                    CASE
                        WHEN f.id IS NOT NULL THEN TRUE
                        ELSE FALSE
                    END AS is_favorite
                FROM cars c
                LEFT JOIN favorites f
                    ON f.car_id = c.id
                    AND f.player_id = %s
                WHERE c.owner_id IS NULL
                    AND c.status = 'market'
                ORDER BY c.id DESC
                """,
                (user["id"],)
            )

            listings = cur.fetchall()

    return {"listings": listings}


# ---------------------------------------------------------
# FAVORITES
# ---------------------------------------------------------

@app.get("/api/favorites")
def api_favorites(user=Depends(get_current_user)):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    c.id,
                    c.name,
                    c.year,
                    c.mileage,
                    c.condition,
                    c.price,
                    c.min_price,
                    c.seller_name,
                    c.description,
                    c.image_url,
                    TRUE AS is_favorite
                FROM favorites f
                JOIN cars c ON c.id = f.car_id
                WHERE f.player_id = %s
                    AND c.owner_id IS NULL
                    AND c.status = 'market'
                ORDER BY f.created_at DESC
                """,
                (user["id"],)
            )

            favorites = cur.fetchall()

    return {"favorites": favorites}


@app.post("/api/favorites/toggle")
def api_favorites_toggle(
    data: FavoriteInput,
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id
                FROM favorites
                WHERE player_id = %s AND car_id = %s
                """,
                (user["id"], data.car_id)
            )

            existing = cur.fetchone()

            if existing:
                cur.execute(
                    """
                    DELETE FROM favorites
                    WHERE player_id = %s AND car_id = %s
                    """,
                    (user["id"], data.car_id)
                )
                return {"success": True, "is_favorite": False}

            cur.execute(
                """
                INSERT INTO favorites (player_id, car_id, created_at)
                VALUES (%s, %s, NOW())
                ON CONFLICT DO NOTHING
                """,
                (user["id"], data.car_id)
            )

    return {"success": True, "is_favorite": True}


# ---------------------------------------------------------
# MY LISTINGS
# ---------------------------------------------------------

@app.get("/api/my-listings")
def api_my_listings(user=Depends(get_current_user)):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    sl.id,
                    sl.car_id,
                    sl.price,
                    sl.created_at,
                    sl.views,
                    sl.favorites,
                    sl.active,
                    c.name,
                    c.year,
                    c.mileage,
                    c.condition,
                    c.image_url,
                    (
                        SELECT COUNT(*)
                        FROM buyer_chats bc
                        WHERE bc.listing_id = sl.id
                    ) AS contacts
                FROM sale_listings sl
                JOIN cars c ON c.id = sl.car_id
                WHERE sl.player_id = %s
                ORDER BY sl.created_at DESC
                """,
                (user["id"],)
            )

            listings = cur.fetchall()

    return {"listings": listings}


# ---------------------------------------------------------
# CREATE LISTING
# ---------------------------------------------------------

@app.post("/api/listings/create")
def api_create_listing(
    data: ListingInput,
    user=Depends(get_current_user)
):
    if data.price <= 0:
        raise HTTPException(
            status_code=400,
            detail="Некорректная цена"
        )

    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT *
                FROM cars
                WHERE id = %s
                    AND owner_id = %s
                """,
                (data.car_id, user["id"])
            )

            car = cur.fetchone()

            if not car:
                raise HTTPException(
                    status_code=404,
                    detail="Автомобиль не найден"
                )

            if car["status"] == "listed":
                raise HTTPException(
                    status_code=400,
                    detail="Автомобиль уже выставлен на продажу"
                )

            cur.execute(
                """
                INSERT INTO sale_listings (
                    player_id,
                    car_id,
                    price,
                    created_at,
                    views,
                    favorites,
                    active
                )
                VALUES (%s, %s, %s, NOW(), 0, 0, TRUE)
                RETURNING id
                """,
                (user["id"], data.car_id, data.price)
            )

            listing = cur.fetchone()

            cur.execute(
                """
                UPDATE cars
                SET status = 'listed',
                    price = %s
                WHERE id = %s
                    AND owner_id = %s
                """,
                (data.price, data.car_id, user["id"])
            )

    return {
        "success": True,
        "listing_id": listing["id"]
    }


# ---------------------------------------------------------
# REMOVE LISTING
# ---------------------------------------------------------

@app.post("/api/listings/remove/{listing_id}")
def api_remove_listing(
    listing_id: int,
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT car_id
                FROM sale_listings
                WHERE id = %s
                    AND player_id = %s
                    AND active = TRUE
                """,
                (listing_id, user["id"])
            )

            listing = cur.fetchone()

            if not listing:
                raise HTTPException(
                    status_code=404,
                    detail="Объявление не найдено"
                )

            cur.execute(
                """
                UPDATE sale_listings
                SET active = FALSE
                WHERE id = %s
                """,
                (listing_id,)
            )

            cur.execute(
                """
                UPDATE cars
                SET status = 'garage'
                WHERE id = %s
                    AND owner_id = %s
                """,
                (listing["car_id"], user["id"])
            )

    return {"success": True}


# ---------------------------------------------------------
# LISTING VIEW
# ---------------------------------------------------------

@app.post("/api/listings/view/{listing_id}")
def api_listing_view(
    listing_id: int,
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE sale_listings
                SET views = views + 1
                WHERE id = %s
                    AND player_id != %s
                    AND active = TRUE
                RETURNING id
                """,
                (listing_id, user["id"])
            )

            result = cur.fetchone()

    return {"success": bool(result)}


# ---------------------------------------------------------
# BUYER GENERATION
# ---------------------------------------------------------

def generate_buyer_chats():
    return


# ---------------------------------------------------------
# BUYER CHAT OPEN
# ---------------------------------------------------------

@app.post("/api/buyer-chat/open/{chat_id}")
def api_buyer_chat_open(
    chat_id: int,
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    bc.id,
                    bc.listing_id,
                    bc.buyer_name,
                    bc.budget,
                    bc.offer,
                    bc.inspected,
                    bc.status,
                    bc.pending_offer,
                    sl.price AS listing_price,
                    c.name AS car_name,
                    c.year,
                    c.image_url
                FROM buyer_chats bc
                JOIN sale_listings sl ON sl.id = bc.listing_id
                JOIN cars c ON c.id = sl.car_id
                WHERE bc.id = %s
                    AND bc.player_id = %s
                """,
                (chat_id, user["id"])
            )

            chat = cur.fetchone()

            if not chat:
                raise HTTPException(
                    status_code=404,
                    detail="Чат не найден"
                )

            cur.execute(
                """
                SELECT id, sender, message, created_at
                FROM buyer_chat_messages
                WHERE chat_id = %s
                ORDER BY created_at ASC
                """,
                (chat_id,)
            )

            messages = cur.fetchall()

    return {
        "chat": chat,
        "messages": messages
    }


# ---------------------------------------------------------
# BUYER MESSAGES
# ---------------------------------------------------------

@app.get("/api/buyer-chat/{chat_id}")
def api_buyer_chat_get(
    chat_id: int,
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    id,
                    listing_id,
                    buyer_name,
                    budget,
                    offer,
                    inspected,
                    status,
                    pending_offer
                FROM buyer_chats
                WHERE id = %s
                    AND player_id = %s
                """,
                (chat_id, user["id"])
            )

            chat = cur.fetchone()

            if not chat:
                raise HTTPException(
                    status_code=404,
                    detail="Чат не найден"
                )

            cur.execute(
                """
                SELECT id, sender, message, created_at
                FROM buyer_chat_messages
                WHERE chat_id = %s
                ORDER BY created_at ASC
                """,
                (chat_id,)
            )

            messages = cur.fetchall()

    return {
        "chat": chat,
        "messages": messages
    }


@app.post("/api/buyer-chat/{chat_id}")
def api_buyer_chat_send(
    chat_id: int,
    data: MessageInput,
    user=Depends(get_current_user)
):
    message = data.message.strip()

    if not message:
        raise HTTPException(
            status_code=400,
            detail="Пустое сообщение"
        )

    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT *
                FROM buyer_chats
                WHERE id = %s
                    AND player_id = %s
                """,
                (chat_id, user["id"])
            )

            chat = cur.fetchone()

            if not chat:
                raise HTTPException(
                    status_code=404,
                    detail="Чат не найден"
                )

            cur.execute(
                """
                INSERT INTO buyer_chat_messages (
                    chat_id,
                    sender,
                    message,
                    created_at
                )
                VALUES (%s, 'player', %s, NOW())
                """,
                (chat_id, message)
            )

            reply = generate_buyer_reply(chat, message)

            if reply:
                cur.execute(
                    """
                    INSERT INTO buyer_chat_messages (
                        chat_id,
                        sender,
                        message,
                        created_at
                    )
                    VALUES (%s, 'buyer', %s, NOW())
                    """,
                    (chat_id, reply)
                )

    return {
        "success": True,
        "reply": reply
    }


# ---------------------------------------------------------
# BUYER INSPECTION
# ---------------------------------------------------------

@app.post("/api/buyer/inspect/{chat_id}")
def api_buyer_inspect(
    chat_id: int,
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT *
                FROM buyer_chats
                WHERE id = %s
                    AND player_id = %s
                """,
                (chat_id, user["id"])
            )

            chat = cur.fetchone()

            if not chat:
                raise HTTPException(
                    status_code=404,
                    detail="Покупатель не найден"
                )

            cur.execute(
                """
                UPDATE buyer_chats
                SET inspected = TRUE
                WHERE id = %s
                """,
                (chat_id,)
            )

            cur.execute(
                """
                INSERT INTO buyer_chat_messages (
                    chat_id,
                    sender,
                    message,
                    created_at
                )
                VALUES (
                    %s,
                    'buyer',
                    'Я осмотрел автомобиль. Давайте обсудим окончательную цену.',
                    NOW()
                )
                """,
                (chat_id,)

            )

    return {"success": True}


# ---------------------------------------------------------
# BUYER DEAL
# ---------------------------------------------------------

@app.post("/api/buyer/deal/{chat_id}")
def api_buyer_deal(
    chat_id: int,
    data: DealInput,
    user=Depends(get_current_user)
):
    if data.action not in ("accept", "reject"):
        raise HTTPException(
            status_code=400,
            detail="Неизвестное действие"
        )

    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    bc.*,
                    sl.car_id,
                    sl.price AS listing_price
                FROM buyer_chats bc
                JOIN sale_listings sl ON sl.id = bc.listing_id
                WHERE bc.id = %s
                    AND bc.player_id = %s
                    AND sl.active = TRUE
                FOR UPDATE
                """,
                (chat_id, user["id"])
            )

            chat = cur.fetchone()

            if not chat:
                raise HTTPException(
                    status_code=404,
                    detail="Сделка не найдена"
                )

            if not chat["inspected"]:
                raise HTTPException(
                    status_code=400,
                    detail="Покупатель ещё не осмотрел автомобиль"
                )

            if data.action == "reject":
                cur.execute(
                    """
                    UPDATE buyer_chats
                    SET status = 'rejected'
                    WHERE id = %s
                    """,
                    (chat_id,)
                )

                return {
                    "success": True,
                    "status": "rejected"
                }

            final_price = (
                chat["pending_offer"]
                or chat["offer"]
                or chat["listing_price"]
            )

            cur.execute(
                """
                UPDATE players
                SET balance = balance + %s,
                    xp = xp + 100
                WHERE id = %s
                """,
                (final_price, user["id"])
            )

            cur.execute(
                """
                UPDATE cars
                SET status = 'sold'
                WHERE id = %s
                    AND owner_id = %s
                """,
                (chat["car_id"], user["id"])
            )

            cur.execute(
                """
                UPDATE sale_listings
                SET active = FALSE
                WHERE id = %s
                """,
                (chat["listing_id"],)
            )

            cur.execute(
                """
                UPDATE buyer_chats
                SET status = 'completed'
                WHERE id = %s
                """,
                (chat_id,)
            )

    return {
        "success": True,
        "status": "completed",
        "price": final_price
    }


# ---------------------------------------------------------
# SELLER CHAT
# ---------------------------------------------------------

@app.post("/api/chat/open/{car_id}")
def api_chat_open(
    car_id: int,
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT *
                FROM cars
                WHERE id = %s
                    AND owner_id IS NULL
                    AND status = 'market'
                """,
                (car_id,)
            )

            car = cur.fetchone()

            if not car:
                raise HTTPException(
                    status_code=404,
                    detail="Автомобиль не найден"
                )

            cur.execute(
                """
                INSERT INTO car_negotiations (
                    player_id,
                    car_id,
                    current_price,
                    original_price,
                    inspected,
                    updated_at
                )
                VALUES (%s, %s, %s, %s, FALSE, NOW())
                ON CONFLICT (player_id, car_id)
                DO UPDATE SET updated_at = NOW()
                RETURNING id, current_price, original_price, inspected
                """,
                (
                    user["id"],
                    car_id,
                    car["price"],
                    car["price"]
                )
            )

            negotiation = cur.fetchone()

            cur.execute(
                """
                SELECT id, sender, message, created_at
                FROM chat_messages
                WHERE player_id = %s
                    AND car_id = %s
                ORDER BY created_at ASC
                """,
                (user["id"], car_id)
            )

            messages = cur.fetchall()

    return {
        "car": car,
        "negotiation": negotiation,
        "messages": messages
    }


@app.get("/api/chat/{car_id}")
def api_chat_get(
    car_id: int,
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT *
                FROM cars
                WHERE id = %s
                """,
                (car_id,)
            )

            car = cur.fetchone()

            if not car:
                raise HTTPException(
                    status_code=404,
                    detail="Автомобиль не найден"
                )

            cur.execute(
                """
                SELECT *
                FROM car_negotiations
                WHERE player_id = %s
                    AND car_id = %s
                """,
                (user["id"], car_id)
            )

            negotiation = cur.fetchone()

            cur.execute(
                """
                SELECT id, sender, message, created_at
                FROM chat_messages
                WHERE player_id = %s
                    AND car_id = %s
                ORDER BY created_at ASC
                """,
                (user["id"], car_id)
            )

            messages = cur.fetchall()

    return {
        "car": car,
        "negotiation": negotiation,
        "messages": messages
    }


@app.post("/api/chat/{car_id}")
def api_chat_send(
    car_id: int,
    data: MessageInput,
    user=Depends(get_current_user)
):
    message = data.message.strip()

    if not message:
        raise HTTPException(
            status_code=400,
            detail="Пустое сообщение"
        )

    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT *
                FROM cars
                WHERE id = %s
                """,
                (car_id,)
            )

            car = cur.fetchone()

            if not car:
                raise HTTPException(
                    status_code=404,
                    detail="Автомобиль не найден"
                )

            cur.execute(
                """
                SELECT *
                FROM car_negotiations
                WHERE player_id = %s
                    AND car_id = %s
                """,
                (user["id"], car_id)
            )

            negotiation = cur.fetchone()

            if not negotiation:
                raise HTTPException(
                    status_code=400,
                    detail="Сначала откройте чат с продавцом"
                )

            cur.execute(
                """
                INSERT INTO chat_messages (
                    player_id,
                    car_id,
                    sender,
                    message,
                    created_at
                )
                VALUES (%s, %s, 'player', %s, NOW())
                """,
                (user["id"], car_id, message)
            )

            reply = generate_seller_reply(
                car,
                negotiation,
                message
            )

            if reply:
                cur.execute(
                    """
                    INSERT INTO chat_messages (
                        player_id,
                        car_id,
                        sender,
                        message,
                        created_at
                    )
                    VALUES (%s, %s, 'seller', %s, NOW())
                    """,
                    (user["id"], car_id, reply)
                )

    return {
        "success": True,
        "reply": reply
    }


# ---------------------------------------------------------
# INSPECT CAR
# ---------------------------------------------------------

@app.post("/api/inspect/{car_id}")
def api_inspect(
    car_id: int,
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT *
                FROM cars
                WHERE id = %s
                    AND owner_id IS NULL
                    AND status = 'market'
                """,
                (car_id,)
            )

            car = cur.fetchone()

            if not car:
                raise HTTPException(
                    status_code=404,
                    detail="Автомобиль не найден"
                )

            cur.execute(
                """
                UPDATE car_negotiations
                SET inspected = TRUE,
                    updated_at = NOW()
                WHERE player_id = %s
                    AND car_id = %s
                RETURNING id
                """,
                (user["id"], car_id)
            )

            result = cur.fetchone()

            if not result:
                raise HTTPException(
                    status_code=400,
                    detail="Сначала откройте чат с продавцом"
                )

    return {
        "success": True,
        "inspection": {
            "name": car["name"],
            "year": car["year"],
            "mileage": car["mileage"],
            "condition": car["condition"],
            "description": car["description"]
        }
    }


# ---------------------------------------------------------
# BUY CAR
# ---------------------------------------------------------

@app.post("/api/buy/{car_id}")
def api_buy(
    car_id: int,
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT *
                FROM cars
                WHERE id = %s
                    AND owner_id IS NULL
                    AND status = 'market'
                FOR UPDATE
                """,
                (car_id,)
            )

            car = cur.fetchone()

            if not car:
                raise HTTPException(
                    status_code=404,
                    detail="Автомобиль уже продан или не найден"
                )

            cur.execute(
                """
                SELECT *
                FROM car_negotiations
                WHERE player_id = %s
                    AND car_id = %s
                """,
                (user["id"], car_id)
            )

            negotiation = cur.fetchone()

            if not negotiation:
                raise HTTPException(
                    status_code=400,
                    detail="Сначала откройте чат с продавцом"
                )

            if not negotiation["inspected"]:
                raise HTTPException(
                    status_code=400,
                    detail="Сначала осмотрите автомобиль"
                )

            purchase_price = negotiation["current_price"]

            cur.execute(
                """
                SELECT balance
                FROM players
                WHERE id = %s
                FOR UPDATE
                """,
                (user["id"],)
            )

            player = cur.fetchone()

            if player["balance"] < purchase_price:
                raise HTTPException(
                    status_code=400,
                    detail="Недостаточно денег"
                )

            cur.execute(
                """
                UPDATE players
                SET balance = balance - %s,
                    xp = xp + 50
                WHERE id = %s
                """,
                (purchase_price, user["id"])
            )

            cur.execute(
                """
                UPDATE cars
                SET owner_id = %s,
                    status = 'garage',
                    price = %s
                WHERE id = %s
                """,
                (user["id"], purchase_price, car_id)
            )

            cur.execute(
                """
                UPDATE car_negotiations
                SET updated_at = NOW()
                WHERE player_id = %s
                    AND car_id = %s
                """,
                (user["id"], car_id)
            )

    return {
        "success": True,
        "price": purchase_price
    }


# ---------------------------------------------------------
# NOTIFICATIONS
# ---------------------------------------------------------

@app.get("/api/notifications/unread-count")
def api_notifications_unread_count(
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT COUNT(*) AS count
                FROM notifications
                WHERE player_id = %s
                    AND is_read = FALSE
                """,
                (user["id"],)
            )

            result = cur.fetchone()

    return {"count": result["count"]}


@app.get("/api/notifications")
def api_notifications(
    user=Depends(get_current_user)
):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    id,
                    type,
                    title,
                    message,
                    is_read,
                    created_at
                FROM notifications
                WHERE player_id = %s
                ORDER BY created_at DESC
                LIMIT 100
                """,
                (user["id"],)
            )

            notifications = cur.fetchall()

            cur.execute(
                """
                UPDATE notifications
                SET is_read = TRUE
                WHERE player_id = %s
                    AND is_read = FALSE
                """,
                (user["id"],)
            )

    return {"notifications": notifications}


# ---------------------------------------------------------
# HEALTH
# ---------------------------------------------------------

@app.get("/api/health")
def api_health():
    return {
        "status": "ok",
        "service": "perekup"
    }


# ---------------------------------------------------------
# STARTUP / SHUTDOWN
# ---------------------------------------------------------

@app.on_event("startup")
def startup():
    init_db()
    start_market_worker()


@app.on_event("shutdown")
def shutdown():
    stop_market_worker()