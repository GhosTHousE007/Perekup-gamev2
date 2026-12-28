"""Файлы игры: сжаты заранее, по отпечатку хранятся на телефоне вечно, после обновы качается только изменившееся."""
import glob
import gzip
import json
import os
import re
import struct

import pytest

from conftest import ROOT, needs_db

STATIC = os.path.join(ROOT, "app/static")


def page_map(client):
    html = client.get("/").text
    return html, json.loads(re.search(r"window.__ASSETS = (\{.*?\});", html)[1])


@needs_db
def test_page_links_carry_fingerprints(client):
    html, marks = page_map(client)
    from app import assets
    links = re.findall(r'(?:src|href)="/static/([^"?]+)\?h=(\w+)"', html)
    assert len(links) > 30 and not re.search(r'"/static/[^"]*\?v=', html) and "__BUILD__" not in html
    for path, mark in links:
        assert assets.digest(path) == mark
    assert html.index("__ASSETS = {\"") < html.index("/static/assets.js") < html.index("/static/i18n.js")
    assert {"models/e34.pk", "models/people.pk", "vendor/three.min.js", "museum3d.js", "geo_ru.js", "sfx/coins.mp3"} <= set(marks)
    r = client.get("/")
    assert "no-cache" in r.headers["cache-control"]
    assert client.get("/", headers={"If-None-Match": r.headers["etag"]}).status_code == 304


@needs_db
def test_everything_the_game_asks_for_exists(client):
    """Каждый файл, который игра грузит сама, есть в списке отпечатков — иначе он качался бы заново."""
    _, marks = page_map(client)
    from app import empire as E
    text = "".join(open(p, encoding="utf-8").read() for p in glob.glob(STATIC + "/*.js"))
    for p in re.findall(r'Assets\.url\("([^"]+\.\w+)"\)', text):
        assert p in marks, p
    scripts = re.findall(r'\bscript\("([^"]+\.js)"', text)
    assert {"press3d.js", "blat3d.js"} <= set(scripts)
    for p in scripts:
        assert p in marks, p
    for f in re.findall(r'"(legends/\w+)\.bin', text) + [m[k].split(".")[0] for m in E.LEGEND_MODELS.values() for k in ("hd", "ld")] + ["e34", "people"]:
        assert f"models/{f}.pk" in marks, f
    names = re.findall(r'"(\w+)"', re.search(r"NAMES\s*=\s*\[(.*?)\]", open(STATIC + "/repair.js", encoding="utf-8").read(), re.S)[1])
    assert names and all(f"sfx/{n}.mp3" in marks for n in names)


@needs_db
def test_right_fingerprint_is_kept_forever(client):
    _, marks = page_map(client)
    for path in ("vendor/three.min.js", "models/e34.pk", "sfx/coins.mp3"):
        r = client.get(f"/static/{path}?h={marks[path]}")
        assert r.status_code == 200 and "immutable" in r.headers["cache-control"], path
        for q in ("", "?v=2", "?h=0000000000"):                # отпечаток не тот — телефон обязан перепроверять
            assert "no-cache" in client.get(f"/static/{path}{q}").headers["cache-control"], path + q
        again = client.get(f"/static/{path}", headers={"If-None-Match": r.headers["etag"]})
        assert again.status_code == 304 and not again.content


@needs_db
def test_script_is_packed(client):
    raw = open(os.path.join(STATIC, "app.js"), "rb").read()
    r = client.get("/static/app.js", headers={"Accept-Encoding": "gzip"})
    assert r.content == raw and r.headers["content-encoding"] == "gzip" and int(r.headers["content-length"]) < len(raw) / 2
    assert "javascript" in r.headers["content-type"]
    plain = client.get("/static/app.js", headers={"Accept-Encoding": "identity"})
    assert plain.content == raw and "content-encoding" not in plain.headers


@needs_db
def test_models_go_out_already_packed(client):
    want = gzip.open(os.path.join(STATIC, "models/people.pk.gz")).read()
    size = os.path.getsize(os.path.join(STATIC, "models/people.pk.gz"))
    r = client.get("/static/models/people.pk", headers={"Accept-Encoding": "gzip"})
    assert r.content == want and r.headers["content-encoding"] == "gzip" and int(r.headers["content-length"]) == size
    r = client.get("/static/models/people.pk", headers={"Accept-Encoding": "identity"})
    assert r.content == want and "content-encoding" not in r.headers
    with client.stream("GET", "/static/models/people.pk", headers={"Accept-Encoding": "gzip, deflate, br"}) as r:
        assert r.headers["content-encoding"] == "br" and int(r.headers["content-length"]) < size


def test_packed_models_are_whole():
    files = glob.glob(STATIC + "/models/**/*.pk.gz", recursive=True)
    assert len(files) == 43 and not glob.glob(STATIC + "/models/**/*.bin", recursive=True)
    for f in files:
        d = gzip.open(f).read()
        n = struct.unpack("<I", d[:4])[0]
        h = json.loads(d[4:4 + n])
        assert h["pk"] == 1
        if "models" in h:
            size = sum(m["nv"] * (6 + (3 if m.get("N") else 0) + 8 + 1) + m["nt"] * 9 for m in h["models"])
        else:
            size = h["nv"] * (14 + (4 if h.get("uv") else 0) + (1 if h.get("grp") else 0)) + h["ni"] * 3
        assert len(d) == 4 + n + size, f


@needs_db
@pytest.mark.parametrize("path", ["nope.js", "models/nope.pk", "%2e%2e/main.py", "..%2f..%2frequirements.txt", "models/e34.pk.gz", "", "models"])
def test_missing_and_foreign_files(client, path):
    assert client.get("/static/" + path).status_code == 404


@needs_db
def test_heartbeat_tells_about_update_and_works(client, M, player):
    pid, h = player
    b = client.post("/api/heartbeat", headers=h).json()["maint"]
    assert b == {"on": False, "build": M.maintenance.build_id()}
    M.maintenance.set_manual("")
    try:
        assert client.post("/api/heartbeat", headers=h).json()["maint"]["on"] is True
    finally:
        M.maintenance.set_manual(None)


@needs_db
def test_traffic_is_counted(client):
    client.get("/static/app.js")
    t = client.get("/api/health?top=1").json()["traffic"]
    assert t["mb"] > 0 and any(row[0] == "/static/app.js" for row in t["top"])
    assert "traffic" not in client.get("/api/health").json()
