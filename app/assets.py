"""Файлы игры: скрипты, стили, 3D-модели, звуки. Каждый байт отсюда — платный трафик и секунды загрузки.

- У файла есть отпечаток содержимого. Страница игры ссылается на него (?h=…), и телефон хранит такой файл, пока отпечаток
  тот же: ни скачивать, ни переспрашивать не надо. После обновы качается только то, что правда изменилось.
- Скрипты и стили сжаты один раз и лежат в памяти сервера. 3D-модели сжаты заранее (.pk.gz и .pk.br, tools/models/pack.py)
  и отдаются с диска как есть — процессор не тратится вовсе.
- Фото машин (cars/p1/…): одно имя — одна картинка навсегда, новая съёмка — новая папка (p2). Отдаются мимо всех проверок.
- traffic — сколько и чего ушло игрокам: видно в /api/health?top=1."""
import functools
import gzip
import hashlib
import json
import mimetypes
import os
import re
import stat
import threading
import time

from anyio import to_thread
from starlette.datastructures import Headers
from starlette.responses import FileResponse, HTMLResponse, Response
from starlette.staticfiles import StaticFiles

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
TEXT = (".js", ".css", ".svg", ".json", ".html", ".txt")
FOREVER = {"cache-control": "public, max-age=31536000, immutable"}
CHECK = {"cache-control": "no-cache, must-revalidate"}
_digests, _kept, _page = {}, {}, {"key": None, "out": None}
_lock = threading.Lock()


# ---------------- отпечатки ----------------
def on_disk(path):
    """Где файл лежит на самом деле: модель models/e34.pk хранится сжатой, models/e34.pk.gz."""
    full = os.path.join(ROOT, path)
    return full + ".gz" if path.endswith(".pk") else full


def digest(path):
    """Отпечаток содержимого: 10 знаков. Файла нет — None."""
    full = on_disk(path)
    try:
        st = os.stat(full)
    except OSError:
        return None
    if not stat.S_ISREG(st.st_mode):
        return None
    key = (st.st_mtime_ns, st.st_size)
    hit = _digests.get(path)
    if hit and hit[0] == key:
        return hit[1]
    with open(full, "rb") as f:
        out = hashlib.file_digest(f, "sha1").hexdigest()[:10]
    _digests[path] = (key, out)
    return out


def dynamic():
    """Что игра подгружает сама по ходу дела: эти отпечатки вшиваются в страницу списком."""
    out = []
    for folder in ("models", "vendor", "sfx", "cars", "menu", "tools"):
        for root, _dirs, files in os.walk(os.path.join(ROOT, folder)):
            for name in files:
                rel = os.path.relpath(os.path.join(root, name), ROOT).replace(os.sep, "/")
                if rel.endswith(".pk.gz"):
                    out.append(rel[:-3])
                elif rel.endswith((".js", ".mp3", ".jpg", ".json")) or folder in ("menu", "tools"):
                    out.append(rel)
    return sorted(out) + [f for f in ("blat3d.js", "electric3d.js", "geo_ru.js", "i18n_en.js", "impact3d.js", "museum3d.js", "platespots.js", "press3d.js") if os.path.exists(os.path.join(ROOT, f))]


_LINK = re.compile(r'((?:src|href)=")/static/([^"?]+)(?:\?[^"]*)?"')


def page(build):
    """Главная страница: (метка, html, сжатый html). Собирается один раз; поменяли файл — пересоберётся."""
    path = os.path.join(ROOT, "index.html")
    if _page["out"] is None or _page["at"] < time.monotonic() - 2:
        with open(path, encoding="utf-8") as f:
            raw = f.read()
        marks = {p: digest(p) for p in dynamic()}

        def link(m):
            h = digest(m[2])
            return f'{m[1]}/static/{m[2]}?h={h}"' if h else m[0]
        html = _LINK.sub(link, raw).replace("window.__ASSETS = {};", "window.__ASSETS = " + json.dumps(marks, separators=(",", ":")) + ";")
        html = html.replace("__BUILD__", build)
        data = html.encode()
        if _page["key"] != data:
            _page.update(key=data, out=(f'W/"{hashlib.sha1(data).hexdigest()[:20]}"', data, gzip.compress(data, 9, mtime=0)))
        _page["at"] = float("inf") if _FROZEN else time.monotonic()
    return _page["out"]


_FROZEN = bool(os.getenv("RENDER"))          # на сервере файлы не меняются до следующей выкладки — проверять нечего


def page_response(request, build):
    tag, data, small = page(build)
    out = {**CHECK, "etag": tag, "vary": "Accept-Encoding"}
    if asked(request.headers, tag):
        return Response(status_code=304, headers=out)
    if "gzip" in request.headers.get("accept-encoding", ""):
        return HTMLResponse(small, headers={**out, "content-encoding": "gzip"})
    return HTMLResponse(data, headers=out)


# ---------------- отдача ----------------
def asked(headers, tag):
    """Телефон спрашивает «не изменилось ли» — и у него уже то, что надо."""
    return tag.removeprefix("W/") in {t.strip().removeprefix("W/") for t in headers.get("if-none-match", "").split(",")}


def pack(path):
    """Скрипт или стиль: (как есть, сжатый) — считается один раз, пока файл не поменяли."""
    mark = digest(path)
    hit = _kept.get(path)
    if hit and hit[0] == mark:
        return hit[1]
    with _lock:                                    # после выкладки за одним файлом приходят сразу все — сжимает первый
        hit = _kept.get(path)
        if hit and hit[0] == mark:
            return hit[1]
        with open(os.path.join(ROOT, path), "rb") as f:
            data = f.read()
        small = gzip.compress(data, 9, mtime=0)
        out = (data, small if len(small) < len(data) else None)
        _kept[path] = (mark, out)
        return out


def model(path, accept, headers=None):
    """3D-модель models/….pk: готовый сжатый файл с диска."""
    full = os.path.join(ROOT, path)
    kw = {"media_type": "application/octet-stream"}
    base = {"vary": "Accept-Encoding", **(headers or {})}
    accept = accept or ""
    if "br" in {a.split(";")[0].strip() for a in accept.split(",")} and os.path.exists(full + ".br"):
        return FileResponse(full + ".br", headers={**base, "content-encoding": "br"}, **kw)
    if "gzip" in accept:
        return FileResponse(full + ".gz", headers={**base, "content-encoding": "gzip"}, **kw)
    with gzip.open(full + ".gz", "rb") as f:
        return Response(f.read(), headers=base, **kw)


class Assets(StaticFiles):
    async def get_response(self, path, scope):
        path = path.replace(os.sep, "/")
        if scope["method"] not in ("GET", "HEAD") or ".." in path or path.endswith((".gz", ".br")):
            return Response(status_code=404)
        full, _ = await to_thread.run_sync(self.lookup_path, path + ".gz" if path.endswith(".pk") else path)
        mark = await to_thread.run_sync(digest, path) if full else None
        if not mark:
            return Response(status_code=404)
        headers = Headers(scope=scope)
        query = scope.get("query_string", b"").decode("latin-1")
        tag = f'W/"{mark}"'
        out = {**(FOREVER if f"h={mark}" in query.split("&") else CHECK), "etag": tag, "vary": "Accept-Encoding"}
        if asked(headers, tag):
            return Response(status_code=304, headers=out)
        if path.endswith(".pk"):
            return await to_thread.run_sync(model, path, headers.get("accept-encoding"), out)
        kind = mimetypes.guess_type(path)[0] or "application/octet-stream"
        if not path.endswith(TEXT):
            return FileResponse(full, media_type=kind, headers=out)
        data, small = _kept[path][1] if path in _kept and _kept[path][0] == mark else await to_thread.run_sync(pack, path)
        if small is not None and "gzip" in headers.get("accept-encoding", ""):
            return Response(small, media_type=kind, headers={**out, "content-encoding": "gzip"})
        return Response(data, media_type=kind, headers=out)


PHOTO = re.compile(r"/static/(cars/p\d+/[0-9a-z]+\.webp)")


@functools.lru_cache(maxsize=500)                     # ходовые модели — из памяти: 500 × ~15 КБ
def photo(path):
    try:
        with open(os.path.join(ROOT, path), "rb") as f:
            return f.read()
    except OSError:
        return None


async def send_photo(path, method, send):
    data = photo(path)
    headers = {**(FOREVER if data else CHECK), "content-type": "image/webp" if data else "text/plain", "content-length": str(len(data or b""))}
    await send({"type": "http.response.start", "status": 200 if data else 404, "headers": [(k.encode(), v.encode()) for k, v in headers.items()]})
    await send({"type": "http.response.body", "body": data if data and method == "GET" else b""})


def warm(build):
    """Заранее, в стороне: страница, отпечатки и сжатые скрипты. Первый игрок после обновы не ждёт."""
    try:
        page(build)
        for name in sorted(os.listdir(ROOT)):
            if name.endswith((".js", ".css")):
                pack(name)
        pack("vendor/three.min.js")
    except OSError as error:
        print(f"[ASSETS] {type(error).__name__}: {error}")


# ---------------- сколько уходит трафика ----------------
_NUM = re.compile(r"/-?\d+")


class Traffic:
    """Считает байты ответов по видам. Обёртка вокруг всего приложения: видит уже сжатое."""
    born = time.monotonic()
    by = {}                                        # вид → [ответов, байт]

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope["path"]
        shot = PHOTO.fullmatch(path) if path.startswith("/static/cars/p") and scope["method"] in ("GET", "HEAD") else None
        kind = "фото машин" if shot else "страница" if path == "/" else path if path.startswith("/static/") else f"{scope['method']} {_NUM.sub('/N', path)}"
        row = self.by.get(kind)
        if row is None:
            row = self.by.setdefault(kind if len(self.by) < 400 else "прочее", [0, 0])

        async def count(message):
            if message["type"] == "http.response.start":
                row[0] += 1
                row[1] += 40 + sum(len(k) + len(v) + 4 for k, v in message.get("headers", ()))
            elif message["type"] == "http.response.body":
                row[1] += len(message.get("body", b""))
            await send(message)
        if shot:
            return await send_photo(shot[1], scope["method"], count)
        await self.app(scope, receive, count)

    @classmethod
    def view(cls, n=25):
        hours = max(1 / 60, (time.monotonic() - cls.born) / 3600)
        rows = sorted(cls.by.items(), key=lambda x: -x[1][1])
        return {"hours": round(hours, 2), "mb": round(sum(r[1] for _, r in rows) / 1e6, 2),
                "mb_per_hour": round(sum(r[1] for _, r in rows) / 1e6 / hours, 2),
                "top": [[k, c, round(b / 1e6, 3)] for k, (c, b) in rows[:n]]}
