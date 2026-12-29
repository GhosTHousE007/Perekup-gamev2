"""Онлайн-торги: расписание и темы залов, залог, стоянка, рассылка игрокам, посты в канал, зал без лишних запросов."""
import asyncio
import json
import threading
import time
from collections import Counter
from datetime import datetime, timedelta

import pytest

from conftest import _ids, balance, needs_db, set_player


def _month(E):
    return E.mp_halls(datetime(2026, 12, 28, tzinfo=E.MSK), n=35 * len(E.MP_HALLS))


# ---------------- расписание, темы, лоты (без базы) ----------------
def test_five_halls_a_day_and_themes_rotate():
    from app import empire as E
    now = datetime(2026, 12, 29, 14, 59, tzinfo=E.MSK)
    assert E.mp_halls(now, n=5, back=1) == ["2026122912", "2026122915", "2026122918", "2026122920", "2026122922", "2026123012"]
    assert E.mp_halls(now + timedelta(minutes=1), n=1, back=1) == ["2026122915", "2026122918"]
    month = _month(E)
    assert len(month) == 175 and len({E.mp_theme(h)["key"] for h in month}) == len(E.MP_THEMES) + 1
    big = [h for h in month if E.mp_is_big(h)]
    assert len(big) == 5 and all(E.mp_start(h).weekday() == 5 and h.endswith("20") for h in big)
    # одна и та же тема не идёт два зала подряд
    assert all(E.mp_theme(a)["key"] != E.mp_theme(b)["key"] for a, b in zip(month, month[1:]))


def test_lots_fit_the_theme_and_start_from_a_million():
    from app import auction, car_catalog, empire as E, main as M
    month = _month(E)
    lots = {h: E.mp_catalog(h, "тест", M.CONDITION_FACTOR, M.DEFECTS, car_catalog.make_listing, auction.SOURCES, car_catalog.CATALOG)
            for h in month}
    assert min(x["start"] for v in lots.values() for x in v) >= 1_000_000
    germans = next(v for h, v in lots.items() if E.mp_theme(h)["key"] == "germans")
    assert all(x["brand"] in E._DE for x in germans if not x["legend"])
    # в 20:00 легенда всегда, в остальные часы — примерно в каждом втором зале, в субботу в 20:00 — «Супра»
    prime = [h for h in month if E.mp_is_prime(h)]
    assert all(lots[h][-1]["legend"] for h in prime)
    assert all(lots[h][-1]["legend"] == "supra" for h in prime if E.mp_is_big(h))
    rest = [bool(lots[h][-1]["legend"]) for h in month if h not in prime]
    assert .38 < sum(rest) / len(rest) < .62
    for day in {h[:8] for h in month}:                       # за день одна легенда дважды не выпадает
        got = Counter(lots[h][-1]["legend"] for h in month if h[:8] == day and lots[h][-1]["legend"])
        assert max(got.values()) == 1


def test_nothing_gives_away_the_dark_horse():
    """По расписанию, цене и ответу сервера нельзя понять, что под покрывалом; секрет другой — и легенды другие."""
    from app import auction, car_catalog, empire as E, main as M
    make = lambda h, secret: E.mp_catalog(h, secret, M.CONDITION_FACTOR, M.DEFECTS, car_catalog.make_listing, auction.SOURCES, car_catalog.CATALOG)
    halls = [h for h in _month(E) if not E.mp_is_prime(h)][:80]
    a, b = [make(h, "раз") for h in halls], [make(h, "два") for h in halls]
    assert [x[-1]["legend"] for x in a] != [x[-1]["legend"] for x in b]
    legends, usual = [x[-1]["start"] for x in a if x[-1]["legend"]], [x[-1]["start"] for x in a if not x[-1]["legend"]]
    assert min(legends) < max(usual) and min(usual) < max(legends)
    for lots in a:
        pub = E.mp_public(lots[-1])
        assert pub["hidden"] and pub["legend"] is False and pub["name"] == "Тёмная лошадка"
        assert all(pub[k] in (None, "") for k in ("brand", "model", "year", "body", "color_hex", "mileage", "est"))
        assert not {"value", "defects", "rules"} & set(pub)
    assert E.mp_public(make("2026122820", "раз")[-1], prime=True)["legend"] is True


# ---------------- залог, опыт, стоянка ----------------
def _fresh(client, M, n, money=61_234_567, level=30):
    out = []
    for _ in range(n):
        pid = next(_ids)
        with M.db() as conn:
            conn.execute("DELETE FROM players WHERE id=%s", (pid,))
            conn.execute("DELETE FROM mp_regs WHERE player_id=%s", (pid,))
        h = {"X-Telegram-Init-Data": f"dev:{pid}"}
        assert client.get("/api/state", headers=h).status_code == 200
        set_player(M, pid, balance=money, level=level, home_city="Москва", city="Москва")
        with M.db() as conn:
            conn.execute("INSERT INTO player_property (player_id, city, kind, slots) VALUES (%s,'Москва','garage',3) ON CONFLICT DO NOTHING", (pid,))
        out.append((pid, h))
    return out


def _finish(M, hour, past=400):
    """Время в зале ушло вперёд: сдвигаем торги в прошлое и даём фоновому потоку их закрыть."""
    from app import torgi as T
    with M.db() as conn:
        row = conn.execute("SELECT state FROM mp_sessions WHERE hour=%s", (hour,)).fetchone()
        st = json.loads(row["state"])
        for ls in st["lots"]:
            for k in ("open", "deadline"):
                if ls.get(k) is not None:
                    ls[k] -= past
        conn.execute("UPDATE mp_sessions SET state=%s WHERE hour=%s", (json.dumps(st, ensure_ascii=False), hour))
    T._sessions.clear()
    T._open["hours"] = None
    with M.db() as conn:
        T.mp_tick(conn)


@needs_db
def test_deposit_comes_back_to_those_who_won_nothing(client, M, monkeypatch):
    from app import empire as E, torgi as T
    (a, ha), (b, hb), (c, hc) = _fresh(client, M, 3)
    assert client.post("/api/mp/dev/restart?delay=-8").status_code == 200
    hour = T.mp_hours()[0]
    with M.db() as conn:                                     # у b и c первый билет уже был
        for p in (b, c):
            conn.execute("INSERT INTO mp_regs (hour, player_id, paddle, back) VALUES ('2026010112',%s,5,0)", (p,))
    r = client.post("/api/mp/register", json={"hour": hour}, headers=ha).json()
    assert r["paid"] == 0 and balance(M, a) == 61_234_567                       # первый билет бесплатный
    for h in (hb, hc):
        assert client.post("/api/mp/register", json={"hour": hour}, headers=h).json()["paid"] == E.MP_TICKET
    assert client.post("/api/mp/register", json={"hour": hour}, headers=hb).status_code == 400
    assert balance(M, b) == 61_234_567 - E.MP_TICKET
    assert client.post("/api/mp/bid", json={"hour": hour}, headers=hb).status_code == 200
    r = client.post("/api/mp/bid", json={"hour": hour, "jump": 5}, headers=ha)
    price = r.json()["live"]["price"]
    gain, real = Counter(), M.xp_reward
    monkeypatch.setattr(M, "xp_reward", lambda conn, pid, n: gain.update({pid: n}) or real(conn, pid, n))
    _finish(M, hour)
    assert balance(M, a) == 61_234_567 - price                                  # победитель платит за машину
    assert balance(M, b) == balance(M, c) == 61_234_567                         # остальным залог вернулся
    with M.db() as conn:
        backs = {r["player_id"]: r["back"] for r in conn.execute("SELECT player_id, back FROM mp_regs WHERE hour=%s", (hour,)).fetchall()}
        sale = conn.execute("SELECT player_id, price FROM mp_sales WHERE hour=%s AND i=0", (hour,)).fetchone()
    assert gain[a] == T.XP_WIN + T.XP_TRY and gain[b] == T.XP_TRY and gain[c] == 0
    assert backs[a] is None and backs[b] == backs[c] == E.MP_TICKET
    assert sale["player_id"] == a and sale["price"] == price
    _finish(M, hour, 0)                                                         # второй раз ничего не возвращаем
    assert balance(M, b) == 61_234_567
    j = client.get("/api/mp", headers=ha).json()
    assert j["price"] == E.MP_TICKET and j["feed"][0]["mine"] and j["feed"][0]["price"] == price


@needs_db
def test_won_car_waits_on_the_parking(client, M):
    from app import torgi as T
    (a, ha), = _fresh(client, M, 1)
    with M.db() as conn:                                     # гараж забит под завязку
        n = M.slots_for(conn, a)
        for i in range(n):
            conn.execute("INSERT INTO cars (owner_id, name, year, mileage, condition, price, min_price, status, city) "
                         "VALUES (%s,'Лада',2010,1000,'Хорошее',100000,90000,'owned','Москва')", (a,))
    assert client.post("/api/mp/dev/restart?delay=-8").status_code == 200
    hour = T.mp_hours()[0]
    assert client.post("/api/mp/register", json={"hour": hour}, headers=ha).status_code == 200
    assert client.post("/api/mp/bid", json={"hour": hour}, headers=ha).status_code == 200
    _finish(M, hour)
    st = client.get("/api/state", headers=ha).json()
    assert st["parked"] == 1 and len(st["garage"]) == n
    j = client.get("/api/mp", headers=ha).json()
    car = j["parked"][0]
    assert j["garage_full"] and client.post("/api/mp/unpark", json={"car_id": car["id"]}, headers=ha).status_code == 403
    assert client.post("/api/listings/create", json={"car_id": car["id"], "price": 1_000_000}, headers=ha).status_code >= 400
    with M.db() as conn:
        conn.execute("UPDATE cars SET status='sold', owner_id=NULL WHERE id=(SELECT MAX(id) FROM cars WHERE owner_id=%s AND name='Лада')", (a,))
        conn.touched.add(a)
    assert client.post("/api/mp/unpark", json={"car_id": car["id"]}, headers=ha).status_code == 200
    st = client.get("/api/state", headers=ha).json()
    assert st["parked"] == 0 and car["id"] in [c["id"] for c in st["garage"]]


@needs_db
def test_tickets_for_removed_hours_are_refunded(client, M):
    from app import empire as E, torgi as T
    (a, _), = _fresh(client, M, 1, money=1_000_000)
    gone = (datetime.now(E.MSK) + timedelta(days=1)).replace(hour=13).strftime("%Y%m%d%H")
    keep = gone[:8] + "15"
    with M.db() as conn:
        for h in (gone, keep):
            conn.execute("INSERT INTO mp_regs (hour, player_id, paddle) VALUES (%s,%s,5)", (h, a))
        T.drop_old_hours(conn)
        T.drop_old_hours(conn)
        backs = {r["hour"]: r["back"] for r in conn.execute("SELECT hour, back FROM mp_regs WHERE player_id=%s", (a,)).fetchall()}
        conn.execute("DELETE FROM mp_regs WHERE player_id=%s", (a,))
    assert balance(M, a) == 1_000_000 + E.MP_TICKET and backs == {gone: E.MP_TICKET, keep: None}


@needs_db
def test_unsold_promised_legend_returns_cheaper(client, M):
    from app import empire as E, torgi as T
    day = datetime(2027, 1, 12, 20, tzinfo=E.MSK)            # вторник и среда
    first, second = E.mp_key(day), E.mp_key(day + timedelta(days=1))
    with M.db() as conn:
        conn.execute("DELETE FROM mp_sessions WHERE hour IN (%s,%s)", (first, second))
        a = json.loads(T.mp_session(conn, first)["lots"])[-1]
        st = E.mp_new_state()
        for ls in st["lots"]:
            ls.update(status="unsold", result={"winner": None, "price": None})
        conn.execute("UPDATE mp_sessions SET state=%s WHERE hour=%s", (json.dumps(st), first))
        b = json.loads(T.mp_session(conn, second)["lots"])[-1]
        conn.execute("DELETE FROM mp_sessions WHERE hour IN (%s,%s)", (first, second))
    assert a["legend"] and b["legend"] == a["legend"] and b["start"] == max(E.MP_MIN_START, E._nice(a["start"] * .7, 100_000))


# ---------------- зал ----------------
@needs_db
def test_hall_waits_for_news_and_answers_at_once_when_it_comes(client, M, monkeypatch):
    from app import torgi as T
    monkeypatch.setattr(T, "HOLD", 1.2)
    (a, ha), (b, hb) = _fresh(client, M, 2)
    assert client.post("/api/mp/dev/restart?delay=-8").status_code == 200
    hour = T.mp_hours()[0]
    assert client.post("/api/mp/register", json={"hour": hour}, headers=ha).status_code == 200
    r = client.get(f"/api/mp/hall?hour={hour}", headers=ha)
    v, me = int(r.headers["x-v"]), json.loads(r.headers["x-me"])
    assert me["pid"] == a and me["paddle"] and json.loads(client.get(f"/api/mp/hall?hour={hour}", headers=hb).headers["x-me"])["paddle"] is None
    v = int(client.get(f"/api/mp/hall?hour={hour}", headers=ha).headers["x-v"])
    t = time.monotonic()
    r = client.get(f"/api/mp/hall?hour={hour}&v={v}", headers=ha)
    assert r.status_code == 204 and not r.content and time.monotonic() - t >= 1            # новостей нет — ждали и ответили «пусто»
    monkeypatch.setattr(T, "HOLD", 12)
    got = {}

    def wait():
        r = client.get(f"/api/mp/hall?hour={hour}&v={v}", headers=ha)
        got.update(at=time.monotonic(), body=r.json())
    th = threading.Thread(target=wait)
    th.start()
    time.sleep(.5)
    t = time.monotonic()
    assert client.post("/api/mp/bid", json={"hour": hour}, headers=ha).status_code == 200
    th.join(6)
    assert got and got["at"] - t < 1.2 and got["body"]["live"]["leader"]["pid"] == a
    assert client.get("/api/mp/hall?hour=2026010112", headers=ha).status_code == 404


@needs_db
def test_hall_never_leaks_the_hidden_car(client, M):
    from app import torgi as T
    (a, ha), = _fresh(client, M, 1)
    assert client.post("/api/mp/dev/restart?delay=-8&skip=4").status_code == 200
    hour = T.mp_hours()[0]
    with M.db() as conn:
        lot = json.loads(T.mp_session(conn, hour)["lots"])[-1]
        conn.execute("DELETE FROM mp_sales")                 # в прошлых тестах этот же лот покупали, и лента покупок честно его показывает
        conn.after.append(T._feed.drop)
    text = client.get(f"/api/mp/hall?hour={hour}", headers=ha).text + client.get("/api/mp", headers=ha).text
    assert lot["name"] not in text and str(lot["value"]) not in text
    assert client.get(f"/api/mp/cover?hour={hour}&i=4").status_code == 404
    _finish(M, hour)                                         # никто не купил — всё равно не показываем
    text = client.get(f"/api/mp/hall?hour={hour}", headers=ha).text + client.get("/api/mp", headers=ha).text
    assert lot["name"] not in text


# ---------------- напоминания ----------------
class FakeTelegram:
    """Свой «Telegram»: принимает sendMessage, помнит, кому что пришло, и отвечает ошибкой тем, кто бота не запускал."""

    def __init__(self, dead=()):
        self.got, self.dead, self.port, self.ready = [], set(dead), None, threading.Event()
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()
        assert self.ready.wait(5)

    def _run(self):
        from aiohttp import web

        async def send(request):
            d = await request.json()
            if d["chat_id"] in self.dead:
                return web.json_response({"ok": False, "error_code": 403, "description": "Forbidden: bot was blocked by the user"}, status=403)
            self.got.append(d)
            return web.json_response({"ok": True, "result": {}})

        async def main():
            app = web.Application()
            app.router.add_post("/{bot}/sendMessage", send)
            runner = web.AppRunner(app)
            await runner.setup()
            site = web.TCPSite(runner, "127.0.0.1", 0)
            await site.start()
            self.port = site._server.sockets[0].getsockname()[1]
            self.loop, self.end = asyncio.get_running_loop(), asyncio.Event()
            self.ready.set()
            await self.end.wait()
            await runner.cleanup()
        asyncio.run(main())

    def stop(self):
        self.loop.call_soon_threadsafe(self.end.set)
        self.thread.join(5)


@pytest.fixture
def bot(M, monkeypatch):
    from aiogram import Bot
    from app import telegram_admin, torgi as T
    monkeypatch.setattr(telegram_admin, "_bot", Bot("123456:TEST"))
    monkeypatch.setattr(telegram_admin, "BOT_TOKEN", "123456:TEST")
    monkeypatch.setattr(T, "_cast", {"hour": None, "done": set()})
    yield telegram_admin
    from app import guard
    asyncio.run_coroutine_threadsafe(telegram_admin._bot.session.close(), guard.LOOP).result(5)


@needs_db
def test_everyone_gets_one_reminder(client, M, bot, monkeypatch):
    from app import empire as E, torgi as T
    (a, ha), (b, _), (c, _), (d, _) = _fresh(client, M, 4)
    hour = E.mp_halls(n=1)[0]
    with M.db() as conn:                                     # b выключил напоминания, c заблокировал бота, у d есть билет
        conn.execute("DELETE FROM mp_cast WHERE hour=%s", (hour,))
        conn.execute("DELETE FROM bot_state")
        T.set_notify(conn, b, False)
        conn.execute("INSERT INTO mp_regs (hour, player_id, paddle) VALUES (%s,%s,7)", (hour, d))
        everyone = {r["id"] for r in conn.execute("SELECT id FROM players").fetchall()} - {b, c} - set(M.BANNED)
        conn.execute("INSERT INTO player_activity (player_id, processed_at, online_until) VALUES (%s, NOW(), NOW()) "
                     "ON CONFLICT (player_id) DO UPDATE SET online_until=NOW()", (d,))
        conn.execute("DELETE FROM player_activity WHERE player_id=%s", (a,))
    tg = FakeTelegram(dead=[c])
    monkeypatch.setattr(T, "TG_API", f"http://127.0.0.1:{tg.port}")
    monkeypatch.setattr(T, "CAST_RATE", 500)
    try:
        real = T.mp_t
        assert T.cast_due() is None or real(hour) > -900
        monkeypatch.setattr(T, "mp_t", lambda h: -899.0 if h == hour else real(h))          # до торгов ровно 15 минут
        assert T.cast_due() == hour and T.alarm()
        T.remind_tick()
        for _ in range(100):
            if hour in T._cast["done"]:
                break
            time.sleep(.1)
        assert hour in T._cast["done"] and T.cast_due() is None
        people = Counter(m["chat_id"] for m in tg.got)
        assert set(people) == everyone and set(people.values()) == {1}                       # каждому и ровно один раз
        order = [m["chat_id"] for m in tg.got]
        assert order.index(d) < order.index(a)                                               # сначала — кто играл недавно
        mine = next(m for m in tg.got if m["chat_id"] == d)
        other = next(m for m in tg.got if m["chat_id"] == a)
        assert "через 14 минут" in mine["text"] or "через 15 минут" in mine["text"]
        assert "Билет у тебя есть" in mine["text"] and "Первый билет бесплатно" in other["text"]
        rows = other["reply_markup"]["inline_keyboard"]
        assert rows[0][0]["web_app"]["url"].endswith("/?go=mp") and rows[1][0]["callback_data"] == "mp_mute"
        with M.db() as conn:
            row = conn.execute("SELECT * FROM mp_cast WHERE hour=%s", (hour,)).fetchone()
            dead = conn.execute("SELECT dead_at FROM bot_state WHERE player_id=%s", (c,)).fetchone()
        assert row["done"] and row["sent"] == len(everyone) and row["dead"] == 1 and dead["dead_at"]
        n = len(tg.got)
        T._cast["done"].clear()                              # сервер перезапустился — второй раз не пишем
        T.remind_tick()
        time.sleep(.5)
        assert len(tg.got) == n and hour in T._cast["done"]
    finally:
        tg.stop()
    T.bot_alive(c)
    assert client.get("/api/mp", headers={"X-Telegram-Init-Data": f"dev:{c}"}).json()["bot_dead"] is False
    assert client.get("/api/mp", headers={"X-Telegram-Init-Data": f"dev:{b}"}).json()["notify"] is False
    assert client.post("/api/mp/notify", json={"on": True}, headers={"X-Telegram-Init-Data": f"dev:{b}"}).json()["on"] is True
    assert client.get("/api/mp", headers={"X-Telegram-Init-Data": f"dev:{b}"}).json()["notify"] is True


@needs_db
def test_entry_does_not_need_the_right_to_write(client, M, monkeypatch):
    """Подписан на канал — вход открыт, даже если боту писать нельзя: ответ об этом телефону и не приходит."""
    from app import torgi as T
    (a, _), = _fresh(client, M, 1)
    asked = []
    monkeypatch.setattr(M, "BOT_TOKEN", "123456:TEST")
    monkeypatch.setattr(M, "get_player_id", lambda data: a)
    monkeypatch.setattr(M, "check_subscription", lambda pid, force=False: True)
    monkeypatch.setattr(T, "can_write", lambda pid: asked.append(pid) and False)
    r = client.get("/api/subscription")
    assert r.status_code == 200 and r.json() == {"subscribed": True, "channel_url": M.CHANNEL_URL} and asked == [a]
    monkeypatch.setattr(M, "check_subscription", lambda pid, force=False: False)
    assert client.get("/api/subscription").json()["subscribed"] is False and asked == [a]


@needs_db
def test_gift_for_notifications(client, M, monkeypatch):
    """Подарок один раз и только когда бот правда может писать; владельцу пишем, когда уведомления именно включились."""
    from app import telegram_admin, torgi as T
    (a, _), (b, _) = _fresh(client, M, 2)
    told, can = [], {"ok": False}
    monkeypatch.setattr(M, "_notify_admin", lambda text, team=False: told.append(text))
    monkeypatch.setattr(telegram_admin, "BOT_TOKEN", "123456:TEST")
    monkeypatch.setattr(T, "ask_telegram", lambda pid: can["ok"])
    H = lambda pid: {"X-Telegram-Init-Data": f"dev:{pid}"}
    state = lambda pid: client.get("/api/state", headers=H(pid)).json()
    money = state(a)["balance"]
    assert T.can_write(a) is False and state(a)["bell"] == {"on": False, "gift": T.BELL_GIFT}
    assert client.post("/api/bell", headers=H(a)).json() == {"ok": False} and state(a)["balance"] == money
    can["ok"] = None
    assert client.post("/api/bell", headers=H(a)).status_code == 503 and not told
    can["ok"] = True
    assert client.post("/api/bell", headers=H(a)).json() == {"ok": True, "paid": T.BELL_GIFT}
    assert client.post("/api/bell", headers=H(a)).json() == {"ok": True, "paid": 0}
    now = state(a)
    assert now["balance"] == money + T.BELL_GIFT and now["bell"] == {"on": True, "gift": 0}
    assert len(told) == 1 and str(a) in told[0] and "Всего подключено" in told[0]
    assert client.post("/api/bell", headers=H(b)).json()["paid"] and len(told) == 1       # и так были включены
    client.post("/api/mp/notify", json={"on": False}, headers=H(b))
    assert state(b)["bell"]["on"] is False
    client.post("/api/mp/notify", json={"on": True}, headers=H(b))
    assert len(told) == 2
    with M.db() as conn:
        T._cast_save("нет", 0, 0, 0, [b])
    T.bot_alive(b)
    T.bot_alive(b)
    assert len(told) == 3 and "Старт" in told[2]


@needs_db
def test_we_know_whom_the_bot_can_write(client, M, monkeypatch):
    """Спросили Telegram — сутки не переспрашиваем; заблокировали бота — узнали; Telegram молчит — считаем, что можно."""
    from app import telegram_admin, torgi as T
    (a, _), = _fresh(client, M, 1)
    answers, asked = [False, True], []
    monkeypatch.setattr(T, "ask_telegram", lambda pid: asked.append(pid) or answers.pop(0))
    assert T.can_write(a) is True and not asked                    # без токена (локально) не проверяем
    monkeypatch.setattr(telegram_admin, "BOT_TOKEN", "123456:TEST")
    assert T.can_write(a) is False and T.can_write(a) is True and T.can_write(a) is True
    assert len(asked) == 2
    with M.db() as conn:                                           # рассылка узнала, что бота заблокировали
        T._cast_save("нет", 0, 0, 0, [a])
        assert conn.execute("SELECT dead_at FROM bot_state WHERE player_id=%s", (a,)).fetchone()["dead_at"]
    answers += [None, False]
    assert T.can_write(a) is True and T.can_write(a) is False


@needs_db
def test_reminder_goes_on_after_a_restart(client, M, bot, monkeypatch):
    """Сервер перезапустился посреди рассылки: продолжаем с того же игрока, а чужую живую рассылку не трогаем."""
    from app import empire as E, torgi as T
    people = [p for p, _ in _fresh(client, M, 3)]
    hour = E.mp_halls(n=1)[0]
    with M.db() as conn:
        conn.execute("DELETE FROM mp_cast WHERE hour=%s", (hour,))
        conn.execute("DELETE FROM bot_state")
        conn.execute("INSERT INTO mp_cast (hour, stage, last_id, sent, worker, beat) VALUES (%s,1,%s,40,'другой',NOW())", (hour, people[0]))
        assert T._claim(conn, hour) is None
        conn.execute("UPDATE mp_cast SET beat=NOW() - INTERVAL '1 minute' WHERE hour=%s", (hour,))
        row = T._claim(conn, hour)
        assert row["stage"] == 1 and row["last_id"] == people[0] and row["sent"] == 40
        conn.execute("DELETE FROM mp_cast WHERE hour=%s", (hour,))
    part = [p for p, _ in T._cast_part(hour, 1, people[0])] + [p for p, _ in T._cast_part(hour, 0, people[0])]
    assert people[0] not in part and set(people[1:]) <= set(part)


# ---------------- канал ----------------
def test_day_summary_time():
    from app import empire as E, torgi as T
    at = lambda d, h, m=0: T.day_due(datetime(2026, 12, d, h, m, tzinfo=E.MSK))
    T._day["done"] = None
    assert [at(29, 12), at(29, 20, 30), at(29, 22, 19)] == [None] * 3              # между залами молчим
    assert at(29, 22, 20) == at(29, 23, 59) == at(30, 0) == at(30, 11, 59) == "20261229" and at(30, 12) is None
    T._day["done"] = "20261229"
    assert at(29, 23) is None and at(30, 23) == "20261230"
    T._day["done"] = None


@needs_db
def test_one_channel_post_per_day(client, M, monkeypatch):
    """После каждого зала в канал ничего не пишем; за день — один пост, когда закрыты все залы."""
    from app import empire as E, guard, telegram_admin, torgi as T
    (a, _), = _fresh(client, M, 1)
    set_player(M, a, nickname="t.me/реклама")
    day, posts = "20240105", []
    monkeypatch.setattr(telegram_admin, "notify_channel_threadsafe", lambda loop, text: posts.append(text))
    monkeypatch.setattr(telegram_admin, "_bot", object())
    monkeypatch.setattr(guard, "LOOP", object())
    monkeypatch.setattr(T, "day_due", lambda now=None: day)

    def state(done):
        st = E.mp_new_state()
        for ls in st["lots"]:
            if done:
                ls["status"], ls["leader"], ls["price"] = "sold", a, 3_000_000
        st["lots"][0]["bids"] = [[1, a, 3_000_000]]
        return json.dumps(st)

    def clean(conn):
        for t in ("mp_sessions", "mp_regs", "mp_sales"):
            conn.execute(f"DELETE FROM {t} WHERE left(hour, 8)=%s", (day,))
        conn.execute("DELETE FROM app_settings WHERE key='mp_day_post'")
    with M.db() as conn:
        clean(conn)
        for h, done in (("12", True), ("22", False)):
            conn.execute("INSERT INTO mp_sessions (hour, lots, state) VALUES (%s,'[]',%s)", (day + h, state(done)))
            conn.execute("INSERT INTO mp_regs (hour, player_id, paddle) VALUES (%s,%s,1)", (day + h, a))
        for h, i, name, price, legend in (("12", 0, "Обычная", 90_000_000, None), ("12", 4, "Toyota <Supra>", 12_000_000, "supra"), ("22", 4, "Лошадка", 3_000_000, None)):
            conn.execute("INSERT INTO mp_sales (hour, i, player_id, name, price, legend, hidden) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                         (day + h, i, a, name, price, legend, i == 4))
        T.mp_finish(conn, day + "12", json.loads(state(True)))
    assert not posts                                                              # зал закрылся — в канале тихо
    T.day_tick()
    assert not posts                                                              # вечерний зал ещё идёт
    with M.db() as conn:
        conn.execute("UPDATE mp_sessions SET state=%s WHERE hour=%s", (state(True), day + "22"))
    T.day_tick()
    T.day_tick()                                                                  # и второй сервер рядом тоже промолчит
    assert len(posts) == 1
    text = posts[0].replace("\u202f", " ").replace("\xa0", " ")
    assert "05.01" in text and "На сумму: <b>15 000 000" in text and "Toyota &lt;Supra&gt;" in text and "Лошадка" in text
    assert not any(w in text for w in ("Обычная", "Продано", "ставки", "t.me"))     # только «тёмные лошадки»
    with M.db() as conn:                                                          # выключено в /torgi — молчим
        conn.execute("DELETE FROM app_settings WHERE key='mp_day_post'")
        T.set_setting(conn, "mp_post_off", "1")
    T.day_tick()
    with M.db() as conn:
        T.set_setting(conn, "mp_post_off", None)
        conn.execute("DELETE FROM mp_sales WHERE left(hour, 8)=%s AND hidden", (day,))
    T.day_tick()                                                                  # ни одной «лошадки» не купили — тоже
    assert len(posts) == 1
    with M.db() as conn:
        clean(conn)
    T._day["done"] = None
    assert T.safe_nick("Вася <b>") == "Вася &lt;b&gt;" and T.safe_nick("@spam") == "Игрок" and T.safe_nick(None) == "Игрок"
    text, cast, post = T.admin_view()
    assert cast and post and "Итог дня в канал" in text
    print(posts[0])


@needs_db
def test_bot_buttons_mute_and_torgi_command(client, M, monkeypatch):
    """«Не напоминать» под сообщением выключает напоминания, /torgi показывает залы и переключатели — только владельцу."""
    from unittest.mock import AsyncMock
    from aiogram import Bot
    from aiogram.types import Update
    from app import telegram_admin as T, torgi
    (a, ha), = _fresh(client, M, 1)
    monkeypatch.setattr(T, "ADMIN_ID", 555)
    bot = Bot("123456:TEST")
    calls = AsyncMock(return_value=True)
    monkeypatch.setattr(type(bot), "__call__", calls)
    dp, n = T.build_dispatcher(bot), [0]

    def feed(**u):
        n[0] += 1
        calls.reset_mock()
        asyncio.run(dp.feed_update(bot, Update.model_validate({"update_id": n[0], **u}, context={"bot": bot})))
        return [c.args[-1] if c.args else None for c in calls.await_args_list]

    def msg(uid, text):
        return {"message_id": 5, "date": 0, "chat": {"id": uid, "type": "private"}, "from": {"id": uid, "is_bot": False, "first_name": "Я"}, "text": text}

    def tap(uid, data):
        return {"id": "1", "from": {"id": uid, "is_bot": False, "first_name": "Я"}, "chat_instance": "1", "data": data, "message": msg(uid, "торги")}
    assert client.get("/api/mp", headers=ha).json()["notify"] is True
    out = feed(callback_query=tap(a, "mp_mute"))
    assert "Больше не напомню" in out[0].text and client.get("/api/mp", headers=ha).json()["notify"] is False
    feed(callback_query=tap(a, "mp_adm:cast"))                                       # чужому кнопки админа не работают
    with M.db() as conn:
        assert torgi.setting(conn, "mp_cast_off") is None
    out = feed(message=msg(555, "/torgi"))
    assert "Онлайн-торги" in out[-1].text and "включены" in out[-1].text and len(out[-1].reply_markup.inline_keyboard) == 2
    feed(callback_query=tap(555, "mp_adm:cast"))
    with M.db() as conn:
        assert torgi.setting(conn, "mp_cast_off") == "1"
    feed(callback_query=tap(555, "mp_adm:cast"))
    with M.db() as conn:
        assert torgi.setting(conn, "mp_cast_off") is None


# ---------------- задание дня и меню ----------------
@needs_db
def test_daily_bid_task_only_when_the_auction_is_open(client, M):
    from app import torgi as T
    (a, ha), (b, hb) = _fresh(client, M, 2)
    set_player(M, a, level=2)
    ids = lambda h: [t["id"] for t in client.get("/api/tasks", headers=h).json()["daily"]]
    assert "d_mp" not in ids(ha) and len(ids(ha)) == 4 and "d_mp" in ids(hb) and len(ids(hb)) == 5
    assert client.post("/api/mp/dev/restart?delay=-8").status_code == 200
    hour = T.mp_hours()[0]
    assert client.post("/api/tasks/claim", json={"id": "d_mp"}, headers=hb).status_code == 400
    client.post("/api/mp/register", json={"hour": hour}, headers=hb)
    assert client.post("/api/mp/bid", json={"hour": hour}, headers=hb).status_code == 200
    before = balance(M, b)
    assert client.post("/api/tasks/claim", json={"id": "d_mp"}, headers=hb).status_code == 200
    assert balance(M, b) == before + 25_000
    st = client.get("/api/state", headers=hb).json()["empire"]
    assert st["mp_ticket"] == T.mp_label(hour) and len(st["mp"]["halls"]) == 4
    if T.mp_t(hour) < 2 * 3600:                # ночью последний зал давно закончился: «идут сейчас» не показываем
        assert st["mp"]["now"]["lot"] == 1
        assert client.post("/api/heartbeat", headers=hb).json()["mp"]["hour"] == hour or client.get("/api/heartbeat", headers=hb).json()["mp"]["hour"] == hour
