"""Скрипты из памяти: сжаты один раз, метка по содержимому, чужие файлы не отдаём."""
import gzip
import os

from conftest import ROOT, needs_db

pytestmark = needs_db


def test_script_is_packed_and_cached(client):
    raw = open(os.path.join(ROOT, "app/static/app.js"), "rb").read()
    r = client.get("/static/app.js?v=1", headers={"Accept-Encoding": "gzip"})
    assert r.status_code == 200 and r.content == raw
    assert r.headers["content-encoding"] == "gzip" and int(r.headers["content-length"]) < len(raw) / 2
    assert "javascript" in r.headers["content-type"] and "no-cache" in r.headers["cache-control"]
    again = client.get("/static/app.js", headers={"If-None-Match": r.headers["etag"]})
    assert again.status_code == 304 and not again.content
    plain = client.get("/static/app.js", headers={"Accept-Encoding": "identity"})
    assert plain.content == raw and "content-encoding" not in plain.headers
    assert client.get("/static/app.js", headers={"If-None-Match": '"old"'}).status_code == 200


def test_changed_file_is_repacked(client, tmp_path):
    from app import assets
    f = tmp_path / "a.js"
    f.write_text("a" * 5000)
    one = assets.pack(str(f), os.stat(f))
    f.write_text("b" * 5001)
    two = assets.pack(str(f), os.stat(f))
    assert one[0] != two[0] and gzip.decompress(two[3]) == b"b" * 5001


def test_missing_and_foreign_files(client):
    assert client.get("/static/nope.js").status_code == 404
    assert client.get("/static/%2e%2e/main.py").status_code == 404
    assert client.get("/static/..%2f..%2frequirements.txt").status_code == 404
