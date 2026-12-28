"""Защита сервера: лимиты запросов, по одному действию игрока за раз, уведомления владельцу в бот.

- Лимит запросов: у каждого игрока и у каждого IP свой «бак» запросов (token bucket).
  Превысил — 429 «Слишком много запросов». Обычная игра в лимит не упирается.
- Одно действие за раз: запросы, которые меняют данные (POST/PUT/PATCH/DELETE), от одного игрока
  выполняются строго по очереди. Две покупки или две выдачи награды «в одну секунду» не проскочат.
- Чей запрос — решает подпись Telegram, а не то, что написано в запросе: чужим именем лимит другому игроку не выжечь.
- Поддельная подпись — в журнал, а если их много — владельцу в бот.
- Размер запроса ограничен (Limits): игре хватает пары килобайт, а мегабайты в памяти сервера ни к чему.
- Уведомления в бот (только ADMIN_ID): ошибки сервера, всплеск нагрузки, подозрительно быстрый рост денег.
  Одинаковые уведомления не чаще раза в N минут.
"""
import asyncio
import json
import re
import time
import traceback
from collections import defaultdict, deque
from urllib.parse import parse_qsl

from fastapi.responses import JSONResponse

from . import live

# ---------------- настройки ----------------
PLAYER_RATE, PLAYER_BURST = 12.0, 40      # запросов в секунду в среднем / сколько можно разом
IP_RATE, IP_BURST = 40.0, 150             # с одного IP (за одним IP бывает много игроков мобильного оператора)
LOAD_ALERT_PER_MIN = 3000                 # больше запросов в минуту — сообщить о всплеске
MONEY_ALERT_MIN = 50_000_000              # рост баланса за 10 минут, о котором стоит знать
MONEY_ALERT_FACTOR = 3                    # …и во столько раз больше прежнего баланса

LOOP = None                               # цикл событий сервера (для отправки сообщений из потоков)
db_reason = lambda: ""                    # main.db_reason: почему база не отвечает
_notify = None                            # telegram_admin.notify_admin_threadsafe


def setup(loop, notify):
    global LOOP, _notify
    LOOP, _notify = loop, notify


# ---------------- уведомления владельцу ----------------
_last_alert = {}


def alert(text, key=None, every=600):
    """Сообщение в бот владельцу. Одинаковый key — не чаще раза в every секунд."""
    key = key or text[:80]
    now = time.time()
    if now - _last_alert.get(key, 0) < every:
        return False
    _last_alert[key] = now
    print(f"[ALERT] {text}")
    if _notify and LOOP:
        try:
            _notify(LOOP, text)
        except Exception as error:  # noqa: BLE001
            print(f"[ALERT ERROR] {type(error).__name__}: {error}")
    return True


# ---------------- кто прислал запрос ----------------
check_sign = None           # main.check_sign: (id, None) — подпись настоящая, (None, почему) — нет; пусто — локальный режим
_forged = {}                # ip → [сколько поддельных, с какого момента, когда писали в журнал]
FORGED_ALERT, FORGED_FOR = 20, 600


def forged(request):
    """Подпись не от Telegram: кто-то собирает запросы руками."""
    ip, now = client_ip(request), time.time()
    if len(_forged) > 5000:
        _forged.clear()
    row = _forged.get(ip)
    if not row or now - row[1] > FORGED_FOR:
        row = _forged[ip] = [0, now, 0]
    row[0] += 1
    if now - row[2] > 60:
        row[2] = now
        print(f"[AUTH] поддельная подпись: {ip} {request.method} {request.url.path[:80]!r}, за 10 минут {row[0]}")
    if row[0] >= FORGED_ALERT:
        import html
        alert(f"🛡 Кто-то пробует войти с поддельной подписью\nАдрес: <code>{html.escape(ip)}</code>, попыток за 10 минут: {row[0]}\n"
              "В игру его не пустило, делать ничего не нужно.", key="forged", every=3600)


def player_key(request):
    raw = request.headers.get("x-telegram-init-data") or ""
    checked = check_sign(raw) if raw and check_sign else None
    if checked:
        if checked[1] == "forged":
            forged(request)
        return f"p:{checked[0]}" if checked[0] else None
    if raw.startswith("dev:"):
        return "p:" + raw[4:]
    if raw:
        try:
            user = json.loads(dict(parse_qsl(raw)).get("user") or "{}")
            if user.get("id"):
                return f"p:{int(user['id'])}"
        except Exception:  # noqa: BLE001
            pass
    return None


def client_ip(request):
    real = request.headers.get("cf-connecting-ip")          # ставит Cloudflare перед Render, подделать его нельзя
    if real:
        return real.strip()[:45]
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()[:45]
    return request.client.host if request.client else "?"


# ---------------- лимит запросов ----------------
class Buckets:
    def __init__(self, rate, burst):
        self.rate, self.burst = rate, burst
        self.state = {}

    def take(self, key):
        now = time.monotonic()
        tokens, last = self.state.get(key, (self.burst, now))
        tokens = min(self.burst, tokens + (now - last) * self.rate)
        if tokens < 1:
            self.state[key] = (tokens, now)
            return False
        self.state[key] = (tokens - 1, now)
        if len(self.state) > 50_000:            # не копим память: забываем давно молчавших
            cut = now - 600
            self.state = {k: v for k, v in self.state.items() if v[1] > cut}
        return True


players = Buckets(PLAYER_RATE, PLAYER_BURST)
ips = Buckets(IP_RATE, IP_BURST)

# ---------------- одно действие игрока за раз ----------------
_locks = defaultdict(asyncio.Lock)


def _player_lock(key):
    if len(_locks) > 20_000:
        for k in [k for k, v in _locks.items() if not v.locked()][:10_000]:
            _locks.pop(k, None)
    return _locks[key]


# ---------------- размер запроса и заголовки защиты ----------------
MAX_BODY = 64 * 1024
MAX_HOOK = 1024 * 1024           # сообщения боту от Telegram

# Скрипты — только свои и телеграмовский, запросы — только на свой сервер, показывать игру внутри чужого сайта нельзя.
# 'unsafe-inline' нужен: кнопки игры написаны через onclick. 'unsafe-eval' — запас для скрипта самого Telegram.
CSP = "; ".join((
    "default-src 'self'", "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://telegram.org", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", "media-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self' data: blob:",
    "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
    "frame-ancestors 'self' https://telegram.org https://*.telegram.org"))
HEADERS = [(b"x-content-type-options", b"nosniff"), (b"referrer-policy", b"strict-origin-when-cross-origin"),
           (b"strict-transport-security", b"max-age=31536000")]


class Limits:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def out(message):
            if message["type"] == "http.response.start":
                kind = next((v for k, v in message.get("headers", ()) if k.lower() == b"content-type"), b"")
                message = {**message, "headers": [*message.get("headers", ()), *HEADERS,
                                                  *([(b"content-security-policy", CSP.encode())] if kind.startswith(b"text/html") else [])]}
            await send(message)

        if scope["method"] not in MUTATING:
            return await self.app(scope, receive, out)
        limit = MAX_HOOK if scope["path"].startswith("/tg/webhook") else MAX_BODY
        parts, size, more = [], 0, True
        length = next((v for k, v in scope["headers"] if k == b"content-length"), b"0")
        big = not length.isdigit() or int(length) > limit
        while more and not big:                    # длину могли и не назвать — считаем сами
            message = await receive()
            if message["type"] != "http.request":
                return                             # отключился, не дослав
            parts.append(message.get("body", b""))
            size, more = size + len(parts[-1]), message.get("more_body", False)
            big = size > limit
        if big:
            return await JSONResponse({"detail": "Слишком большой запрос"}, status_code=413)(scope, receive, out)
        body = b"".join(parts)
        sent = False

        async def again():
            nonlocal sent
            if sent:
                return await receive()
            sent = True
            return {"type": "http.request", "body": body, "more_body": False}
        await self.app(scope, again, out)


# ---------------- нагрузка ----------------
_minute = {"start": time.time(), "n": 0}
_recent_errors = deque(maxlen=50)


def _count_request():
    now = time.time()
    if now - _minute["start"] >= 60:
        n = _minute["n"]
        _minute.update(start=now, n=0)
        if n > LOAD_ALERT_PER_MIN:
            alert(f"📈 Всплеск нагрузки: {n} запросов за минуту. Если игра тормозит — пора на тариф Render помощнее.",
                  key="load", every=3600)
    _minute["n"] += 1


MUTATING = {"POST", "PUT", "PATCH", "DELETE"}
# Сообщения в чат ждут ответа ИИ (до десятков секунд) и денег не двигают — их не ставим в очередь,
# чтобы игрок мог в это время покупать и чинить.
NO_QUEUE = re.compile(r"^/api/(chat|buyer-chat)/\d+$")
_NUM = re.compile(r"/-?\d+")
SKIP_PATHS = ("/static/", "/api/health", "/tg/webhook")


async def middleware(request, call_next):
    path = request.url.path
    if path == "/" or path.startswith(SKIP_PATHS) or not path.startswith("/api/"):
        return await call_next(request)
    if path != "/api/mp/hall":           # зал торгов сам присылает новости: запросов много, но они почти ничего не стоят
        _count_request()
    live.source.set(f"{request.method} {_NUM.sub('/N', path)}")
    live.db.count(came=1)

    who = player_key(request)
    if not ips.take(client_ip(request)) or (who and not players.take(who)):
        return JSONResponse({"detail": "Слишком много запросов — подожди секунду"}, status_code=429)

    async def run():
        try:
            response = await call_next(request)
        except Exception as error:  # noqa: BLE001
            if type(error).__name__ == "NumericValueOutOfRange" or "NUL (0x00)" in str(error):     # такое шлют руками, а не из игры
                return JSONResponse({"detail": "Так нельзя"}, status_code=400)
            _report(request, error)
            return JSONResponse({"detail": "Ошибка на сервере — мы уже разбираемся"}, status_code=500)
        if response.status_code >= 500:
            _report(request, None, response.status_code)
        return response

    if who and request.method in MUTATING and not NO_QUEUE.match(path):
        async with _player_lock(who):
            return await run()
    return await run()


def _report(request, error, status=500):
    where = f"{request.method} {request.url.path}"
    if error is not None:
        tb = "".join(traceback.format_exception(type(error), error, error.__traceback__))[-1500:]
        print(f"[SERVER ERROR] {where}\n{tb}")
        what = f"{type(error).__name__}: {str(error)[:300]}"
    else:
        what = f"ответ {status}"
    _recent_errors.append((time.time(), where))
    import html
    if type(error).__name__ == "PoolTimeout":          # база не отвечает — одно сообщение, а не по одному на каждый адрес
        reason = db_reason() or "все соединения заняты, ошибок подключения не было"
        alert(f"🗄 База данных не отвечает\n<code>{html.escape(where)}</code>\nПричина: {html.escape(reason)}", key="db-pool", every=600)
        return
    alert(f"🔥 Ошибка на сервере\n<code>{html.escape(where)}</code>\n{html.escape(what)}",
          key=f"err:{where}:{type(error).__name__ if error else status}", every=600)


# ---------------- слежение за деньгами ----------------
_snap = {"at": 0.0, "bal": {}}


def money_watch(conn, every=600):
    """Раз в 10 минут: у кого баланс вырос подозрительно сильно и быстро (не подарком админа)."""
    now = time.time()
    if now - _snap["at"] < every:
        return
    rows = conn.execute("SELECT id, nickname, balance FROM players").fetchall()
    cur = {int(r["id"]): (int(r["balance"]), r["nickname"]) for r in rows}
    prev = _snap["bal"]
    first = not _snap["at"]
    _snap.update(at=now, bal={k: v[0] for k, v in cur.items()})
    if first:
        return
    for pid, (bal, nick) in cur.items():
        was = prev.get(pid)
        if was is None:
            continue
        grow = bal - was
        if grow < MONEY_ALERT_MIN or bal < max(was, 1) * MONEY_ALERT_FACTOR:
            continue
        admin = conn.execute("""SELECT 1 FROM transactions WHERE player_id=%s AND kind='admin'
                                AND created_at > %s LIMIT 1""",
                             (pid, time.strftime("%Y-%m-%dT%H:%M", time.gmtime(now - every - 120)))).fetchone()
        if admin:
            continue
        top = conn.execute("""SELECT title, amount FROM transactions WHERE player_id=%s AND amount > 0
                              ORDER BY id DESC LIMIT 3""", (pid,)).fetchall()
        lines = "\n".join(f"• {t['title']}: +{int(t['amount']):,} ₽".replace(",", " ") for t in top)
        import html
        alert(f"💰 Подозрительно быстрый рост денег\nИгрок: <b>{html.escape(nick or str(pid))}</b> <code>{pid}</code>\n"
              f"За 10 минут: {was:,} → {bal:,} ₽".replace(",", " ") + (f"\nПоследние доходы:\n{html.escape(lines)}" if lines else "")
              + f"\n\nПроверить: /player {pid}", key=f"money:{pid}", every=6 * 3600)
