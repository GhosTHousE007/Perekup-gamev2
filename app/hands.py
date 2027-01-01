"""Рынок легенд: живые игроки продают друг другу экспонаты из музея. Отдельно от Авторынка с ботами.

Объявление — строка в p2p_ads, сама машина остаётся у продавца. Объявление видно, только пока легенда правда его.
Цену продавец ставит любую, торга нет, купить можно и без него. Легенда сразу встаёт в музей покупателя,
вторую такую же купить нельзя. Опыт, рейтинги и война районов от этих сделок не растут: иначе двое друзей
накрутили бы их, гоняя одну машину туда-сюда.
"""
import html

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

from . import empire as E
from . import empire_routes as R
from . import guard, live, plates_routes, progress, telegram_admin
from . import main as M

router = APIRouter()

LEVEL = 5                                # с этого уровня открыт рынок легенд: новый второй аккаунт сразу не торгует
FEE = .05                                # комиссия с продавца — эти деньги уходят из игры
PRICE_MAX = 1_000_000_000_000            # цена любая, это только чтобы лишний ноль не сломал счёт
PAIR_MAX, PAIR_HOURS = 3, 24             # столько сделок за сутки у одних и тех же двоих
rub = R.rub


def init_tables(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS p2p_ads (
            car_id BIGINT PRIMARY KEY, seller_id BIGINT NOT NULL, price BIGINT NOT NULL,
            listed_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    conn.execute("CREATE INDEX IF NOT EXISTS p2p_ads_seller ON p2p_ads (seller_id)")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS p2p_deals (
            id BIGSERIAL PRIMARY KEY, car_id BIGINT NOT NULL, seller_id BIGINT NOT NULL, buyer_id BIGINT NOT NULL,
            name TEXT NOT NULL, legend TEXT, price BIGINT NOT NULL, got BIGINT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    conn.execute("CREATE INDEX IF NOT EXISTS p2p_deals_pair ON p2p_deals (seller_id, buyer_id, at DESC)")
    conn.execute("CREATE INDEX IF NOT EXISTS p2p_deals_buyer ON p2p_deals (buyer_id, at DESC)")


def gate(conn, pid):
    if M.feature_level(conn, pid) < LEVEL:
        raise HTTPException(403, f"🔒 Рынок легенд — с {LEVEL} уровня")


def gone():
    """Объявления больше нет: общую ленту перечитываем, игроку говорим почему."""
    _ads.drop()
    raise HTTPException(404, "Опоздал: легенду уже купили или сняли с продажи")


# =====================================================================
# ОБЪЯВЛЕНИЯ
# =====================================================================
_ads = live.Keep(20)                     # лента одна на всех

ADS_SQL = """SELECT c.*, a.price AS ask, a.seller_id AS ad_seller, a.listed_at AS ad_at FROM p2p_ads a
             JOIN cars c ON c.id=a.car_id AND c.owner_id=a.seller_id AND c.status='owned' AND c.legend IS NOT NULL """


def legend_view(car):
    lg = E.LEGEND_BY_KEY.get(car["legend"]) or {}
    return {**{k: car[k] for k in ("id", "name", "brand", "model", "year", "mileage", "body", "color", "color_hex", "gearbox", "legend")},
            "plate": plates_routes.car_plate(car), "worth": int(lg.get("value") or car["price"]), "story": lg.get("story") or ""}


def ad_view(car):
    return {**legend_view(car), "price": int(car["ask"]), "seller": int(car["ad_seller"]), "at": car["ad_at"].isoformat()}


def ads(conn):
    return M.remember(conn, _ads, "all", lambda: [ad_view(c) for c in conn.execute(ADS_SQL + "ORDER BY a.listed_at DESC LIMIT 300").fetchall()])


def with_sellers(conn, rows):
    people = R.player_rows(conn, [r["seller"] for r in rows])
    return [{**r, "nick": people.get(r["seller"], {}).get("nick", "Игрок"), "seller_level": people.get(r["seller"], {}).get("level", 1)} for r in rows]


@router.get("/api/hands")
def api_hands(x_telegram_init_data: str | None = Header(default=None)):
    """Весь экран одним запросом: чужие объявления, свои, легенды, которые можно выставить, и последние сделки."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db(quiet=True) as conn:
        gate(conn, pid)
        me = M.player_seen(conn, pid)
        cars = conn.execute("""SELECT c.*, a.price AS ask, a.seller_id AS ad_seller, a.listed_at AS ad_at FROM cars c
                               LEFT JOIN p2p_ads a ON a.car_id=c.id AND a.seller_id=c.owner_id
                               WHERE c.owner_id=%s AND c.legend IS NOT NULL AND c.status='owned' ORDER BY c.id DESC""", (pid,)).fetchall()
        deals = conn.execute("""SELECT name, price, got, seller_id, at FROM p2p_deals WHERE seller_id=%s OR buyer_id=%s
                                ORDER BY id DESC LIMIT 8""", (pid, pid)).fetchall()
        return {"items": with_sellers(conn, [r for r in ads(conn) if r["seller"] != pid]),
                "mine": [ad_view(c) for c in cars if c["ask"] is not None], "free": [legend_view(c) for c in cars if c["ask"] is None],
                "deals": [{"name": d["name"], "money": int(d["got"]) if d["seller_id"] == pid else -int(d["price"]), "at": d["at"].isoformat()} for d in deals],
                "have": [r["legend"] for r in conn.execute("SELECT legend FROM museum WHERE player_id=%s", (pid,)).fetchall()],
                "fee": FEE, "max": PRICE_MAX, "balance": int(me["balance"]), "cap": progress.price_cap(int(me["level"] or 1))}


class SellIn(BaseModel):
    car_id: int
    price: int


@router.post("/api/hands/sell")
@M.retry_deadlock
def api_hands_sell(data: SellIn, x_telegram_init_data: str | None = Header(default=None)):
    """Выставить легенду или поменять цену в своём объявлении. Цена любая."""
    pid = M.player_id_from_header(x_telegram_init_data)
    if not 1 <= data.price <= PRICE_MAX:
        raise HTTPException(400, f"Цена — от 1 ₽ до {rub(PRICE_MAX)}")
    with M.db() as conn:
        gate(conn, pid)
        plates_routes.lock_player(conn, pid)                       # как и покупка: сначала хозяин, потом машина
        car = conn.execute("SELECT id, name, legend FROM cars WHERE id=%s AND owner_id=%s AND status='owned' FOR UPDATE", (data.car_id, pid)).fetchone()
        if not car:
            raise HTTPException(404, "Такой машины в гараже нет")
        if car["legend"] not in E.LEGEND_BY_KEY:
            raise HTTPException(400, "На этом рынке продают только легенды из музея")
        # новая цена поднимает объявление в ленте не чаще раза в сутки
        old = conn.execute("""WITH was AS (SELECT seller_id FROM p2p_ads WHERE car_id=%(c)s)
                              INSERT INTO p2p_ads (car_id, seller_id, price) VALUES (%(c)s, %(p)s, %(v)s)
                              ON CONFLICT (car_id) DO UPDATE SET seller_id=EXCLUDED.seller_id, price=EXCLUDED.price,
                                  listed_at=CASE WHEN p2p_ads.seller_id=EXCLUDED.seller_id AND p2p_ads.listed_at > now() - interval '1 day'
                                                 THEN p2p_ads.listed_at ELSE now() END
                              RETURNING (SELECT seller_id FROM was) AS was""", {"c": car["id"], "p": pid, "v": data.price}).fetchone()["was"]
        conn.after.append(_ads.drop)
        return {"ok": True, "message": f"✏️ Новая цена: {rub(data.price)}" if old == pid else f"🏛️ {car['name']}: выставлена за {rub(data.price)}"}


class CarIn(BaseModel):
    car_id: int


@router.post("/api/hands/unsell")
@M.retry_deadlock
def api_hands_unsell(data: CarIn, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        plates_routes.lock_player(conn, pid)
        if not conn.execute("DELETE FROM p2p_ads WHERE car_id=%s AND seller_id=%s RETURNING car_id", (data.car_id, pid)).fetchone():
            raise HTTPException(404, "Объявления уже нет: легенду купили или сняли с продажи")
        conn.after.append(_ads.drop)
        return {"ok": True, "message": "🏛️ Легенда снята с продажи"}


# =====================================================================
# ПОКУПКА
# =====================================================================
class BuyIn(BaseModel):
    car_id: int
    price: int


@router.post("/api/hands/buy")
@M.retry_deadlock
def api_hands_buy(data: BuyIn, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        gate(conn, pid)
        ad = conn.execute("SELECT seller_id FROM p2p_ads WHERE car_id=%s", (data.car_id,)).fetchone()
        if not ad:
            gone()
        seller = int(ad["seller_id"])
        if seller == pid:
            raise HTTPException(400, "Это твоя же легенда")
        # сначала оба игрока по порядку номеров, потом машина: так две встречные сделки не заблокируют друг друга
        for who in sorted((pid, seller)):
            plates_routes.lock_player(conn, who)
        car = conn.execute(ADS_SQL + "WHERE a.car_id=%s AND a.seller_id=%s FOR UPDATE OF a, c", (data.car_id, seller)).fetchone()
        if not car:
            gone()
        price, legend, name = int(car["ask"]), car["legend"], car["name"]
        if data.price != price:
            _ads.drop()
            raise HTTPException(409, f"Продавец поменял цену: теперь {rub(price)}")
        if conn.execute("SELECT 1 FROM museum WHERE player_id=%s AND legend=%s", (pid, legend)).fetchone():
            raise HTTPException(400, "🏛️ Такая легенда у тебя уже есть")
        M.check_can_buy(conn, pid, price, museum=True)
        n = conn.execute("""SELECT COUNT(*) AS n FROM p2p_deals WHERE at > now() - make_interval(hours => %s)
                            AND ((seller_id=%s AND buyer_id=%s) OR (seller_id=%s AND buyer_id=%s))""", (PAIR_HOURS, seller, pid, pid, seller)).fetchone()["n"]
        if int(n) >= PAIR_MAX:
            raise HTTPException(400, f"С этим игроком сегодня уже {PAIR_MAX} сделки. Завтра можно снова")
        got = price - int(price * FEE)
        plates_routes.pay(conn, pid, -price)
        plates_routes.pay(conn, seller, got)
        conn.execute("DELETE FROM p2p_ads WHERE car_id=%s", (car["id"],))
        # легенда сразу у нового хозяина дома; часы в игре у каждого свои, поэтому следы прошлых перевозок стираем
        conn.execute("""UPDATE cars SET owner_id=%s, spot=NULL, purchase_price=%s, owners=COALESCE(owners, 1) + 1, city=COALESCE(%s, city),
                               arrive_at=NULL, tow_from=NULL, tow_depart=NULL, tow_group=NULL, tow_kind=NULL WHERE id=%s""",
                     (pid, price, M.player_row(conn, pid)["home_city"], car["id"]))
        conn.execute("DELETE FROM museum WHERE player_id=%s AND legend=%s", (seller, legend))
        conn.execute("UPDATE player_empire SET car_id=NULL WHERE player_id=%s AND car_id=%s", (seller, car["id"]))      # была личной тачкой продавца
        R.put_in_museum(conn, pid, legend, car["id"])
        conn.execute("INSERT INTO p2p_deals (car_id, seller_id, buyer_id, name, legend, price, got) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                     (car["id"], seller, pid, name, legend, price, got))
        M.log_transaction(conn, pid, "p2p", f"Рынок легенд: купил {name}", -price, car_id=car["id"])
        M.log_transaction(conn, seller, "p2p", f"Рынок легенд: продал {name}", got, car_id=car["id"])
        nick = R.player_rows(conn, [pid]).get(pid, {}).get("nick") or "Игрок"
        M.add_notification(conn, seller, f"🏛️ {nick} купил твою легенду {name} за {rub(price)}. На счёт пришло {rub(got)}")
        conn.after.append(_ads.drop)
        if not live.is_online(seller):
            text = f"🏛️ <b>{html.escape(name)}</b>: легенду купил {html.escape(nick)} за {rub(price)}.\nНа твой счёт в игре пришло {rub(got)}."
            conn.after.append(lambda: telegram_admin.notify_user_threadsafe(guard.LOOP, seller, text))
        return {"ok": True, "balance": int(M.balance_of(conn, pid)), "slot": R.legend_slot(legend), "message": f"🏛️ {name} твоя за {rub(price)}"}


def cleanup(conn):
    """Раз в час убираем объявления, у которых легенда уже не у продавца."""
    conn.execute("DELETE FROM p2p_ads a WHERE NOT EXISTS (SELECT 1 FROM cars c WHERE c.id=a.car_id AND c.owner_id=a.seller_id AND c.legend IS NOT NULL)")
