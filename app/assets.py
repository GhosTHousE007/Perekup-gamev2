"""Скрипты и стили игры из памяти, уже сжатыми.

Раньше сервер сжимал каждый файл заново при каждой загрузке: один вход в игру после обновы — это 3,5 МБ скриптов,
и на слабом процессоре Render сразу после выкладки все игроки ждали друг друга. Теперь файл сжимается один раз.
Метка (ETag) считается по содержимому: после обновы телефон скачивает только то, что правда изменилось."""
import gzip
import hashlib
import mimetypes
import os
import stat
import threading

from anyio import to_thread
from starlette.datastructures import Headers
from starlette.responses import Response
from starlette.staticfiles import StaticFiles

TEXT = (".js", ".css", ".svg", ".json", ".html", ".txt")
_kept, _lock = {}, threading.Lock()


def pack(path, st):
    """(метка, тип, как есть, сжатый) — считается один раз, пока файл не поменяли."""
    key = (st.st_mtime_ns, st.st_size)
    hit = _kept.get(path)
    if hit and hit[0] == key:
        return hit[1]
    with _lock:                                    # после выкладки за одним файлом приходят сразу все — сжимает первый
        hit = _kept.get(path)
        if hit and hit[0] == key:
            return hit[1]
        with open(path, "rb") as f:
            data = f.read()
        kind = mimetypes.guess_type(path)[0] or "text/plain"
        small = gzip.compress(data, 9, mtime=0)
        out = (f'W/"{hashlib.sha1(data).hexdigest()[:20]}"', kind, data, small if len(small) < len(data) else None)
        _kept[path] = (key, out)
        return out


class Assets(StaticFiles):
    async def get_response(self, path, scope):
        headers = Headers(scope=scope)
        if scope["method"] not in ("GET", "HEAD") or not path.endswith(TEXT) or "range" in headers:
            return await super().get_response(path, scope)
        full, st = await to_thread.run_sync(self.lookup_path, path)
        if st is None or not stat.S_ISREG(st.st_mode):
            return await super().get_response(path, scope)
        hit = _kept.get(full)
        tag, kind, data, small = hit[1] if hit and hit[0] == (st.st_mtime_ns, st.st_size) else await to_thread.run_sync(pack, full, st)
        out = {"etag": tag, "vary": "Accept-Encoding"}
        asked = {t.strip().removeprefix("W/") for t in headers.get("if-none-match", "").split(",")}
        if tag.removeprefix("W/") in asked:
            return Response(status_code=304, headers=out)
        if small is not None and "gzip" in headers.get("accept-encoding", ""):
            return Response(small, media_type=kind, headers={**out, "content-encoding": "gzip"})
        return Response(data, media_type=kind, headers=out)


def warm(folder):
    """Сжать всё заранее, в стороне: первый игрок после обновы не ждёт."""
    for root, _dirs, files in os.walk(folder):
        for name in files:
            if name.endswith(TEXT):
                path = os.path.realpath(os.path.join(root, name))
                try:
                    pack(path, os.stat(path))
                except OSError as error:
                    print(f"[ASSETS] {name}: {error}")
