"""Слова ИИ-продавца не расходятся с ценой на кнопке «Купить»."""
import json

import pytest

from conftest import needs_db, set_player


def test_price_tolerance_is_only_rounding(M):
    assert M.reply_mentions_wrong_price("Хорошо, за 31 тысячу беру и бегом оформляем!", [32_000])
    assert not M.reply_mentions_wrong_price("Отдам за 32 тысячи", [32_000])
    assert not M.reply_mentions_wrong_price("45,3 млн и забирай", [45_270_000])


@pytest.mark.parametrize("text", ["Оформились — считай твоя теперь!", "Тогда поздравляю с покупкой, On1yGoingUp!",
                                  "Всегда пожалуйста. Береги мою ласточку!", "Congratulations, it's yours!"])
def test_sold_claims(M, text):
    assert M.claims_sold(text)


@pytest.mark.parametrize("text", ["Машина ещё продаётся, приезжайте.", "Оформим у юриста, если решишься.", "Цена 32 000 ₽, жми «Купить».",
                                  "Она у меня одна, берёг её."])
def test_normal_talk_is_not_a_sale(M, text):
    assert not M.claims_sold(text)


VERDICT = {"tone": "neutral", "apology": False, "bargain": False, "args": [], "bluff": False}


def test_last_thousand_on_cheap_car(M):
    neg = {"current_price": 32_000, "original_price": 38_000, "used_args": "[]", "weak_pushes": 3, "mood": 0}
    assert M.seller_decide("покупаю за 31000₽", VERDICT, neg, 30_000, "stubborn")[:2] == (31_000, "accepted")
    assert M.seller_decide("покупаю за 31000₽", VERDICT, neg, 32_000, "stubborn")[0] == 32_000


def chat(client, M, monkeypatch, h, car, text, reply):
    monkeypatch.setattr(M, "get_ai_reply", lambda *a, **k: reply)
    monkeypatch.setattr(M, "ai_quick", lambda *a, **k: "")
    r = client.post(f"/api/chat/{car}", json={"message": text}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


@needs_db
def test_words_match_the_button(client, M, player, monkeypatch):
    pid, h = player
    set_player(M, pid, balance=200_000)
    with M.db() as conn:
        car = conn.execute("""
            INSERT INTO cars (owner_id, name, brand, model, year, mileage, condition, price, min_price, status, seller_name, market_price,
                              body, color_hex, hidden_defects, city, price_city, expires_at, listed_at)
            VALUES (NULL, 'ВАЗ Тест', 'ВАЗ', 'Тест', 2024, 9000, 'Хорошее', 32000, 32000, 'market', 'Андрей', 34000,
                    'sedan', '#ffffff', '[]', 'Москва', 'Москва', NOW() + INTERVAL '5 hours', NOW()) RETURNING id""").fetchone()["id"]
    client.post("/api/chat/open", json={"car_id": car}, headers=h)
    # «согласился» на чужую цену или без решения сервера — такой ответ до игрока не доходит
    for text, said in (("за 31000 отдашь?", "Хорошо, за 31 тысячу беру и бегом оформляем!"),
                       ("за 31000 отдашь?", "Уговорил, по рукам!"), ("хорошо", "Оформились — считай твоя теперь!")):
        r = chat(client, M, monkeypatch, h, car, text, said)
        assert r["price"] == 32_000 and r["reply"] != said and "31" not in r["reply"]
    # старая оговорка в переписке (до исправления): продавец держит слово
    with M.db() as conn:
        conn.execute("INSERT INTO chat_messages (player_id, car_id, sender, message, created_at) VALUES (%s,%s,'seller',%s,%s)",
                     (pid, car, "Хорошо, за 31 тысячу беру и бегом оформляем!", M.now()))
    r = chat(client, M, monkeypatch, h, car, "покупаю за 31000₽", "Договорились, 31 000 ₽, жми «Купить».")
    assert r["price"] == 31_000 and "31 000" in r["reply"]
    # и дальше по тысяче вниз не съезжает
    assert chat(client, M, monkeypatch, h, car, "за 30000", "Нет.")["price"] == 31_000
