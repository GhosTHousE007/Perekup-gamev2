"""Пневмогайковёрт: покупается один раз, виден ремонту и не обязателен — трещоткой чинится всё как раньше."""
import os
import re

from conftest import ROOT, needs_db

STATIC = os.path.join(ROOT, "app/static")


def test_files_are_in_place():
    from app import assets
    have = set(assets.dynamic())
    assert {"impact3d.js", "tools/impact.webp", "sfx/impact_hit.mp3", "sfx/impact_run.mp3", "sfx/impact_end.mp3"} <= have
    js = open(os.path.join(STATIC, "repair.js"), encoding="utf-8").read()
    for name in re.findall(r'"(impact_\w+)"', js):
        assert os.path.exists(os.path.join(STATIC, "sfx", name + ".mp3")), name


def test_never_required():
    from app import main as M
    assert not any("impact" in tools for tools in M.PART_TOOLS.values())
    assert M.SHOP_ITEMS["impact"]["group"] == "hand"          # всегда с собой, в любом городе


@needs_db
def test_buy_once(client):
    from app import main as M
    h = {"X-Telegram-Init-Data": "dev:981234"}
    client.get("/api/state", headers=h)
    price = M.SHOP_ITEMS["impact"]["price"]
    with M.db() as conn:
        conn.execute("UPDATE players SET balance=%s, level=1 WHERE id=981234", (price * 2,))
    low = client.post("/api/shop/buy", json={"item": "impact"}, headers=h)
    assert low.status_code >= 400                              # до 3 уровня рано
    with M.db() as conn:
        conn.execute("UPDATE players SET level=5 WHERE id=981234")
    assert client.post("/api/shop/buy", json={"item": "impact"}, headers=h).json()["balance"] == price
    assert client.post("/api/shop/buy", json={"item": "impact"}, headers=h).status_code == 400
    assert next(i for i in client.get("/api/shop", headers=h).json()["items"] if i["id"] == "impact")["owned"]
