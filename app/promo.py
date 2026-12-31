"""Промокоды: владелец создаёт их в боте (/promo), игроки вводят в игре и получают деньги или случайную легенду."""
import re
import secrets
from datetime import datetime, timedelta, timezone

MAX_AMOUNT = 1_000_000_000_000
MAX_USES = 1_000_000
MAX_DAYS = 3650
CODE_RE = re.compile(r"[A-ZА-Я0-9_-]{3,24}")
BOOST_AMOUNT = 500_000          # личный промокод за голос (буст) за канал
BOOST_ABC = "ACEFHJKLMNPRTUXY3479"  # без похожих знаков 0/O, 1/I, 8/B

# «ПЕРЕКУП» с русской и с латинской «Е» на вид одинаковы — считаем их одним кодом
_LOOKALIKE = str.maketrans("АВЕКМНОРСТУХ", "ABEKMHOPCTYX")


class PromoError(Exception):
    """Текст показываем игроку или владельцу как есть."""


def clean(text):
    """Как код показываем: заглавные буквы, без пробелов. None — такой код невозможен."""
    s = re.sub(r"\s+", "", str(text or "")).upper().replace("Ё", "Е")
    return s if CODE_RE.fullmatch(s) else None


def key_of(code):
    return code.translate(_LOOKALIKE)


def ensure_tables(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS promo_codes (
            id BIGSERIAL PRIMARY KEY,
            code_key TEXT NOT NULL UNIQUE,
            code TEXT NOT NULL,
            amount BIGINT NOT NULL CHECK (amount > 0),
            max_uses INTEGER NOT NULL CHECK (max_uses > 0),
            used INTEGER NOT NULL DEFAULT 0,
            active BOOLEAN NOT NULL DEFAULT TRUE,
            expires_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS promo_uses (
            promo_id BIGINT NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
            player_id BIGINT NOT NULL,
            amount BIGINT NOT NULL,
            used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (promo_id, player_id)
        )
    """)
    # Личный код: ввести может только этот игрок, в общий список /promo не попадает
    conn.execute("ALTER TABLE promo_codes ADD COLUMN IF NOT EXISTS owner_id BIGINT")
    # Код на легенду: вместо денег — случайная машина для музея (amount у него ни на что не влияет)
    conn.execute("ALTER TABLE promo_codes ADD COLUMN IF NOT EXISTS legend BOOLEAN NOT NULL DEFAULT FALSE")
    conn.execute("ALTER TABLE promo_uses ADD COLUMN IF NOT EXISTS legend TEXT")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS boost_rewards (
            player_id BIGINT PRIMARY KEY,
            promo_id BIGINT NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS promo_uses_player ON promo_uses (player_id, used_at DESC)")


def create(conn, code, amount, max_uses, days=None, legend=False):
    if legend:
        amount = 1                             # в таблице сумма обязана быть больше нуля
    c = clean(code)
    if not c:
        raise PromoError("Код — от 3 до 24 знаков: буквы, цифры, «-» и «_»")
    if not 1 <= amount <= MAX_AMOUNT:
        raise PromoError("Сумма — от 1 ₽ до 1 трлн ₽")
    if not 1 <= max_uses <= MAX_USES:
        raise PromoError("Активаций — от 1 до 1 000 000")
    if days is not None and not 1 <= days <= MAX_DAYS:
        raise PromoError("Срок — от 1 до 3650 дней")
    expires = datetime.now(timezone.utc) + timedelta(days=days) if days else None
    row = conn.execute("""INSERT INTO promo_codes (code_key, code, amount, max_uses, expires_at, legend) VALUES (%s,%s,%s,%s,%s,%s)
                          ON CONFLICT (code_key) DO NOTHING RETURNING *""",
                       (key_of(c), c, amount, max_uses, expires, legend)).fetchone()
    if not row:
        raise PromoError(f"Промокод {c} уже был. Придумай другой код")
    return row


def boost_code(conn, pid):
    """Личный промокод за голос за канал: один на человека навсегда (голос можно снять и отдать снова).
    Возвращает (промокод, новый ли он)."""
    conn.execute("SELECT pg_advisory_xact_lock(%s)", (int(pid),))      # два голоса сразу — всё равно один код
    row = conn.execute("""SELECT c.* FROM boost_rewards b JOIN promo_codes c ON c.id=b.promo_id
                          WHERE b.player_id=%s""", (pid,)).fetchone()
    if row:
        return row, False
    while True:
        try:
            row = create(conn, "BOOST-" + "".join(secrets.choice(BOOST_ABC) for _ in range(6)), BOOST_AMOUNT, 1)
            break
        except PromoError:                     # такой код уже есть — берём другой
            continue
    conn.execute("UPDATE promo_codes SET owner_id=%s WHERE id=%s", (pid, row["id"]))
    conn.execute("INSERT INTO boost_rewards (player_id, promo_id) VALUES (%s,%s)", (pid, row["id"]))
    return row, True


def turn_off(conn, code):
    c = clean(code)
    row = c and conn.execute("UPDATE promo_codes SET active=FALSE WHERE code_key=%s RETURNING *", (key_of(c),)).fetchone()
    if not row:
        raise PromoError("Такого промокода нет. Список: /promo")
    return row


def listing(conn, limit=30):
    return conn.execute("""SELECT *, (expires_at IS NOT NULL AND expires_at <= now()) AS expired
                           FROM promo_codes WHERE owner_id IS NULL ORDER BY created_at DESC LIMIT %s""", (limit,)).fetchall()


def redeem(conn, pid, code):
    """Засчитать активацию (деньги или легенду выдаёт вызывающий в той же транзакции). Строка кода блокируется:
    последнюю активацию не заберут двое."""
    c = clean(code)
    row = c and conn.execute("SELECT * FROM promo_codes WHERE code_key=%s FOR UPDATE", (key_of(c),)).fetchone()
    if not row:
        raise PromoError("Такого промокода нет. Проверь, правильно ли ввёл")
    if row["owner_id"] and int(row["owner_id"]) != int(pid):
        raise PromoError("Это личный промокод другого игрока")
    if conn.execute("SELECT 1 FROM promo_uses WHERE promo_id=%s AND player_id=%s", (row["id"], pid)).fetchone():
        raise PromoError("Ты уже активировал этот промокод")
    if not row["active"] or (row["expires_at"] and row["expires_at"] <= datetime.now(timezone.utc)):
        raise PromoError("Этот промокод больше не действует")
    if row["used"] >= row["max_uses"]:
        raise PromoError("Активации закончились — кто-то успел раньше")
    conn.execute("INSERT INTO promo_uses (promo_id, player_id, amount) VALUES (%s,%s,%s)", (row["id"], pid, 0 if row["legend"] else row["amount"]))
    return conn.execute("UPDATE promo_codes SET used=used+1 WHERE id=%s RETURNING *", (row["id"],)).fetchone()


def note_legend(conn, promo_id, pid, name):
    conn.execute("UPDATE promo_uses SET legend=%s WHERE promo_id=%s AND player_id=%s", (name, promo_id, pid))


def history(conn, pid):
    return [{"code": r["code"], "amount": int(r["amount"]), "legend": r["legend"]} for r in conn.execute(
        """SELECT c.code, u.amount, u.legend FROM promo_uses u JOIN promo_codes c ON c.id=u.promo_id
           WHERE u.player_id=%s ORDER BY u.used_at DESC LIMIT 30""", (pid,)).fetchall()]
