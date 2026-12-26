"""Фото машин в объявлениях: у каждой модели — свои, спереди и сзади; телефон качает их один раз."""
import glob
import json
import os
import re
import shutil
import struct
import subprocess

import pytest

from conftest import ROOT, needs_db

STATIC = os.path.join(ROOT, "app/static")


def key(brand, model):
    """Имя файла: FNV-1a от «марка|модель» — как в carphoto.js и tools/photos/batch.py."""
    h = 0x811C9DC5
    for b in f"{brand}|{model}".encode():
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return "%08x" % h


def models():
    from app import car_catalog as CC, empire as E
    return [(c["brand"], c["model"]) for c in CC.CATALOG] + [(x["brand"], x["model"]) for x in E.LEGENDS]


def photo_set():
    s = json.loads(re.search(r"window\.CAR_PHOTOS\s*=\s*(\{.*\})", open(STATIC + "/carphotos.js", encoding="utf-8").read())[1])
    cut = lambda t: {t[i:i + 6] for i in range(0, len(t), 6)}
    redo = {h: d for d, t in s.get("redo", {}).items() for h in cut(t)}                       # переснятые машины — в своих папках
    return (lambda k: redo.get(k[:6], s["dir"])), cut(s["front"]), cut(s["front"] if s["back"] == "=" else s["back"])


def test_every_model_has_its_photos():
    folder, front, back = photo_set()
    keys = {key(*m): m for m in models()}
    assert len(keys) == len(set(models())) and len({k[:6] for k in keys}) == len(keys)       # имена не совпали
    missing = [m for k, m in keys.items() if k[:6] not in front or k[:6] not in back]
    assert not missing, missing[:10]
    names = {os.path.relpath(f, STATIC + "/cars") for f in glob.glob(f"{STATIC}/cars/p*/*")}
    assert names == {f"{folder(k)}/{k}{size}.webp" for k in keys for size in "slb"}           # ни пропавших, ни лишних


def test_photo_files_fit_the_layout():
    """В файле два слоя и поля между ними: ширина к высоте — 2,03125, на это рассчитан .mk-photo в style.css."""
    files = glob.glob(f"{STATIC}/cars/p*/*.webp")
    total = {"s": 0, "l": 0, "b": 0}
    for f in files:
        d = open(f, "rb").read()
        assert d[:4] == b"RIFF" and d[8:16] == b"WEBPVP8 ", f
        w, h = (x & 0x3FFF for x in struct.unpack("<HH", d[26:30]))
        assert w / h == 2.03125 and h == (320 if f.endswith("s.webp") else 512), (f, w, h)
        total[f[-6]] += len(d)
        assert len(d) < 70_000, (f, len(d))
    n = len(files) / 3
    assert total["s"] / n < 16_000 and total["l"] / n < 32_000 and total["b"] / n < 32_000    # трафик платный
    assert "background-size: 203.125% auto" in open(STATIC + "/style.css", encoding="utf-8").read()


@pytest.mark.skipif(not shutil.which("node"), reason="нет node")
def test_phone_finds_the_same_names():
    js = """
        global.window = global; global.CSS = { supports: () => true }; global.Image = class {};
        eval(require("fs").readFileSync(process.argv[1] + "/carphotos.js", "utf8")); eval(require("fs").readFileSync(process.argv[1] + "/carphoto.js", "utf8"));
        const list = JSON.parse(require("fs").readFileSync(0, "utf8"));
        console.log(JSON.stringify({ keys: list.map(([brand, model]) => CarPhoto.key({ brand, model })), byName: list.map(([brand, model]) => CarPhoto.key({ name: brand + " " + model })),
            urls: list.map(([brand, model]) => CarPhoto.css(CarPhoto.key({ brand, model }), "#c43a31").match(/url\\((.+?)\\)/)[1]), hidden: CarPhoto.key({ brand: list[0][0], model: list[0][1], hidden: true }), none: CarPhoto.key({ name: "Самодельный вездеход" }), css: CarPhoto.css("0123abcd", "#c43a31"), odd: CarPhoto.css("0123abcd", "red;x:url(1)") }));"""
    want = models()
    out = json.loads(subprocess.run(["node", "-e", js, STATIC], input=json.dumps(want), capture_output=True, text=True, check=True).stdout)
    assert out["keys"] == [key(*m) for m in want]
    folder = photo_set()[0]
    assert out["urls"] == [f"/static/cars/{folder(key(*m))}/{key(*m)}s.webp" for m in want]    # переснятые — из своей папки
    assert sum(k is not None for k in out["byName"]) > len(want) * .98                         # старые машины без марки — по названию
    assert out["hidden"] is None and out["none"] is None
    assert out["css"].startswith("background-color:#c43a31;") and "red" not in out["odd"]


@needs_db
def test_photo_is_kept_forever_and_counted(client):
    folder = photo_set()[0](key("BMW", "X5 M"))
    path = f"/static/cars/{folder}/{key('BMW', 'X5 M')}s.webp"
    r = client.get(path)
    assert r.status_code == 200 and r.headers["content-type"] == "image/webp" and "immutable" in r.headers["cache-control"]
    assert r.content == open(STATIC + path.removeprefix("/static"), "rb").read() and int(r.headers["content-length"]) == len(r.content)
    assert client.head(path).status_code == 200 and not client.head(path).content
    for bad in (f"/static/cars/{folder}/0000000zs.webp", f"/static/cars/{folder}/..%2f..%2f..%2fmain.py", "/static/cars/p99/a.webp"):
        r = client.get(bad)
        assert r.status_code == 404 and "immutable" not in r.headers.get("cache-control", ""), bad
    assert any(row[0] == "фото машин" for row in client.get("/api/health?top=1").json()["traffic"]["top"])


@needs_db
def test_market_gives_what_the_photo_needs(client, player):
    _, headers = player
    _, front, _ = photo_set()
    items = [c for c in client.get("/api/listings?v=2&limit=50", headers=headers).json()["items"] if "Тест" not in c["name"]]          # другие тесты кладут на рынок свои машины
    assert items
    for c in items:
        assert key(c["brand"], c["model"])[:6] in front and re.fullmatch(r"#[0-9a-f]{6}", c["color_hex"]), c
    ad = client.get(f"/api/market/car/{items[0]['id']}", headers=headers).json()
    assert ad["brand"] == items[0]["brand"] and ad["model"] == items[0]["model"] and ad["color_hex"] == items[0]["color_hex"]


def test_body_types_named_by_hand():
    from app import car_catalog as CC
    body = {f"{c['brand']} {c['model']}": c["body"] for c in CC.CATALOG}
    for name, want in {"Hongqi H9": "sedan", "Audi RS e-tron GT": "sedan", "Volkswagen Bora": "sedan", "Ford Sierra": "hatch", "Volkswagen Scirocco": "hatch",
                       "Mercedes-Benz Unimog U5023": "pickup", "Subaru Impreza 22B STi": "coupe", "BMW X5 M": "suv", "Audi RS 6": "wagon", "Ferrari 812 Superfast": "coupe",
                       "Mercedes-Benz Sprinter": "van", "ВАЗ 2107": "sedan"}.items():
        assert body[name] == want, name
    assert not [n for n in CC.BODY_FIX if n not in body]                                      # опечаток в списке нет
