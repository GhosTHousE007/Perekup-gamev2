"""Разбор цены из сообщений игрока (торг). Без базы."""
import os

os.environ.setdefault("DATABASE_URL", "postgresql://unused/unused")

import pytest

from app import main as M


@pytest.mark.parametrize("text, price", [
    ("Отдадите за 450 000?", 450_000),
    ("давай 300к", 300_000),
    ("1,5 млн и забираю", 1_500_000),
    ("Давайте 500 000, я и так 50к скинула", 500_000),
    ("пробег 160 тыс, отдам за 900 000", 900_000),
    ("2014 года, могу 700 000", 700_000),
    ("Would you take 100k?", 100_000),
    ("I can offer 1,200,000 rub", 1_200_000),
    ("how about 1.5m", 1_500_000),
    ("It has 150k km on it, I offer 300k", 300_000),
    ("ok 450 000", 450_000),
])
def test_offer_is_parsed(text, price):
    assert M.offered_price(text) == price


@pytest.mark.parametrize("text", ["Здравствуйте, машина ещё продаётся?", "hi is it available", "Какой пробег? 150 тыс км"])
def test_no_offer_in_small_talk(text):
    assert M.offered_price(text) is None
