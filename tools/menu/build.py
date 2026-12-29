"""Картинки двора для главного меню: шесть домов, у каждого Новый год, зима и тёплый сезон.

    pip install playwright pillow numpy && playwright install chromium
    python tools/menu/build.py                      все 18 картинок (около трёх минут)
    python tools/menu/build.py dorm,flat ny         только эти дома и сезоны

Сцена собрана в yard.js (three.js r128 из игры), снимается без экрана. Пишет в app/static/menu:
<дом>_<сезон>.webp — сам фон, <дом>_<сезон>_env.webp — что отражается в машине. Размеры, горизонт и «зум» камеры
должны совпадать с таблицей P в app/static/menuscene.js, иначе машина встанет мимо асфальта.
"""
import base64
import functools
import http.server
import io
import os
import sys
import threading

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(HERE, "..", "..", "app")
OUT = os.path.join(APP, "static", "menu")
HOMES = ("dorm", "room", "studio", "flat", "house", "penthouse")
SEASONS = ("ny", "winter", "summer")
W, H, SCALE, SMOOTH = 538, 945, 2.4, 2            # размер картинки в точках экрана, запас резкости, сглаживание


class Site(http.server.SimpleHTTPRequestHandler):
    """Страница сцены из этой папки, а файлы игры — из app/static. Модели лежат сжатыми, отдаём их как сервер игры."""

    def translate_path(self, path):
        path = path.split("?")[0]
        root = APP if path.startswith("/static/") else HERE
        full = os.path.normpath(os.path.join(root, path.lstrip("/")))
        return full if full.startswith(os.path.normpath(root)) else HERE

    def do_GET(self):
        full = self.translate_path(self.path)
        if full.endswith(".pk") and os.path.exists(full + ".gz"):
            with open(full + ".gz", "rb") as f:
                body = f.read()
            self.send_response(200)
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def log_message(self, *args):
        pass


def png(url):
    return Image.open(io.BytesIO(base64.b64decode(url.split(",")[1]))).convert("RGB")


def render(browser, address, home, season):
    page = browser.new_page(viewport={"width": 800, "height": 1000})
    page.set_default_timeout(900_000)
    page.on("pageerror", lambda e: print("  ошибка в сцене:", str(e)[:500]))
    page.goto(address)
    page.evaluate(f"GEN('{home}','{season}',{SCALE},{SMOOTH})")
    big = np.asarray(png(page.evaluate("document.getElementById('cv').toDataURL('image/png')"))).astype(np.float32)
    w, h = round(W * SCALE), round(H * SCALE)
    small = big.reshape(h, SMOOTH, w, SMOOTH, 3).mean((1, 3))
    small += np.random.default_rng(3).triangular(-1.1, 0, 1.1, small.shape[:2])[..., None]      # лёгкое зерно: небо без «ступенек»
    yard = Image.fromarray(np.clip(small + .5, 0, 255).astype(np.uint8))
    page.goto(address)
    env = png(page.evaluate(f"ENVSTRIP('{home}','{season}')")["png"])
    page.close()
    return yard, env


def main(homes, seasons):
    os.makedirs(OUT, exist_ok=True)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Site))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_address[1]}/gen.html"
    with sync_playwright() as p:
        for home in homes:
            for season in seasons:
                browser = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
                yard, env = render(browser, address, home, season)
                browser.close()
                name = os.path.join(OUT, f"{home}_{season}")
                yard.save(name + ".webp", quality=80, method=6)
                env.save(name + "_env.webp", quality=92, method=6)
                print(home, season, os.path.getsize(name + ".webp") // 1024, "КБ", flush=True)
    server.shutdown()


if __name__ == "__main__":
    main(sys.argv[1].split(",") if len(sys.argv) > 1 else HOMES, sys.argv[2].split(",") if len(sys.argv) > 2 else SEASONS)
