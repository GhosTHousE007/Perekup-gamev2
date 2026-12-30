"""Главное меню: у каждого дома есть свой двор на каждый сезон, а у каждой кнопки — значок и экран, куда она ведёт."""
import glob
import json
import os
import re

import pytest

from conftest import ROOT, needs_db

STATIC = os.path.join(ROOT, "app/static")
SEASONS = ("ny", "winter", "summer")


def read(name):
    with open(os.path.join(STATIC, name), encoding="utf-8") as f:
        return f.read()


def houses():
    from app import empire as E
    return [h["key"] for h in E.HOUSES]


def test_every_home_has_its_yard():
    """Переехал — двор сменился. Без картинки за машиной была бы пустота."""
    table = re.search(r"const HOMES = \{(.*?)\n  \};", read("menuscene.js"), re.S)[1]
    assert set(re.findall(r"(\w+): \{sign", table)) == set(houses())
    for h in houses():
        for s in SEASONS:
            for end, most in (("", 260_000), ("_env", 40_000)):
                p = os.path.join(STATIC, "menu", f"{h}_{s}{end}.webp")
                assert os.path.exists(p), p
                assert 2_000 < os.path.getsize(p) < most, (p, os.path.getsize(p))      # с телефона это качают по сотовой сети
                with open(p, "rb") as f:
                    head = f.read(12)
                assert head[:4] == b"RIFF" and head[8:] == b"WEBP"
    assert len(os.listdir(os.path.join(STATIC, "menu"))) == len(houses()) * len(SEASONS) * 2      # и ничего лишнего


@needs_db
def test_yards_are_kept_on_the_phone(client):
    """Двор лежит на телефоне по отпечатку: второй раз не качается, а после обновы качается только новый."""
    marks = json.loads(re.search(r"window.__ASSETS = (\{.*?\});", client.get("/").text)[1])
    for h in houses():
        for s in SEASONS:
            for end in ("", "_env"):
                assert f"menu/{h}_{s}{end}.webp" in marks
    path = "menu/dorm_ny.webp"
    r = client.get(f"/static/{path}?h={marks[path]}")
    assert r.status_code == 200 and "immutable" in r.headers["cache-control"] and r.headers["content-type"] == "image/webp"


def menu_html():
    html = read("index.html")
    start = html.index('id="screen-menu"')
    return html, html[start:html.index("</section>", start)]


def test_menu_icons_exist():
    html, _ = menu_html()
    have = set(re.findall(r'<symbol id="(mi-[\w-]+)"', html))
    used = set(re.findall(r'href="#(mi-[\w-]+)"', html))
    for p in glob.glob(STATIC + "/*.js"):
        text = open(p, encoding="utf-8").read()
        used |= {"mi-" + n for n in re.findall(r'Menu\.(?:mi|card)\("([\w-]+)"', text)}
        used |= set(re.findall(r'href="#(mi-[\w-]+)"', text))
    assert len(have) > 12 and used <= have, used - have


def test_menu_buttons_lead_somewhere():
    html, menu = menu_html()
    screens = set(re.findall(r'id="screen-([\w-]+)"', html))
    asked = re.findall(r"showScreen\('([\w-]+)'\)", menu)
    assert {"settings", "tasks", "achievements", "calendar", "leaders", "season", "story", "home", "garage", "map"} <= set(asked)
    asked += re.findall(r"showScreen\('([\w-]+)'\)", re.search(r'\$\("menu-life"\)(.*?)\n    \}', read("empire.js"), re.S)[0])        # плашки «жильё» и «тачка»
    assert "life" in asked
    assert set(asked) <= screens
    for call in ("openProfile()", "Empire.openMuseum(0)", "Nomera.open()", "openWorkshopMenu()", "Torgi.open()"):
        assert call in menu, call


@pytest.mark.parametrize("name", ["menu.js", "menuscene.js", "empire.js", "war.js", "torgi.js", "unlock.js", "app.js"])
def test_scripts_find_their_menu_places(name):
    """Скрипты наполняют меню по id: пропал id — пропала строка в меню, и никто бы не заметил."""
    html, _ = menu_html()
    ids = set(re.findall(r'\bid="([\w-]+)"', html))
    asked = {i for i in re.findall(r'(?:\$|getElementById)\("((?:menu|mm)-[\w-]+)"\)', read(name))}
    assert asked <= ids, asked - ids


def test_season_changes_by_itself():
    """Новый год, зима и тёплый сезон идут по календарю телефона: границы зимы — 15 ноября и 15 марта."""
    js = read("menuscene.js")
    assert "NewYear.on" in js and "day > 14" in js and "day < 16" in js


def test_nomera_ne_veshaut_slabyj_telefon():
    """Вход в «Номера» держит одну 3D-сцену, ничего лишнего не собирает и помнит вылет."""
    from pathlib import Path
    st = Path(__file__).resolve().parent.parent / "app" / "static"
    plates, press, menu = ((st / f).read_text(encoding="utf-8") for f in ("plates.js", "press3d.js", "menuscene.js"))
    assert plates.index("MenuScene.park()") < plates.index("await Press3D.create(")
    assert "park" in menu.split("return {start, stop,")[1][:20]
    assert "loseContext" in press.split("const supported")[1][:400]
    assert "for (const t of [4, 5, 6])" not in plates
    assert plates.index('if (store("boot") === "1")') < plates.index("async function makeStage")      # до любого открытия экрана: меню метку стирает
