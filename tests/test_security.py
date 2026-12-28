"""Защита: подпись Telegram, лимиты, размер запроса, закрытые страницы, секреты в коде, деньги только по расчёту сервера."""
import hashlib
import hmac
import json
import os
import re
import subprocess
import time
from pathlib import Path
from urllib.parse import urlencode

import pytest
from conftest import needs_db

TOKEN = "123456:TEST"
ROOT = Path(__file__).resolve().parent.parent


def sign(pid, token=TOKEN, age=0, **over):
    data = {"auth_date": str(int(time.time()) - age), "user": json.dumps({"id": pid, "first_name": "Т"}), **over}
    key = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    data["hash"] = hmac.new(key, "\n".join(f"{k}={v}" for k, v in sorted(data.items())).encode(), hashlib.sha256).hexdigest()
    return urlencode(data)


def test_signature(M, monkeypatch):
    monkeypatch.setattr(M, "BOT_TOKEN", TOKEN)
    assert M.check_sign(sign(7)) == (7, None) and M.check_sign("") == (None, "empty") and M.check_sign(sign(7, age=90_000)) == (None, "old")
    swapped = sign(7).replace("%22id%22%3A+7", "%22id%22%3A+8")
    assert "%3A+8" in swapped
    for raw in (sign(7, token="1:X"), swapped, "dev:7", "user=1", "hash=%D0%B0&user={}", sign(7, user="[]")):
        assert M.check_sign(raw) == (None, "forged"), raw


def test_real_server_without_token_lets_nobody_in(client, M, monkeypatch):
    """Пропал BOT_TOKEN на Render — игра закрыта, а не «все вошли первым игроком»."""
    monkeypatch.setattr(M, "ON_SERVER", True)
    assert client.get("/api/state", headers={"X-Telegram-Init-Data": "dev:1"}).status_code == 503
    assert client.post("/api/maintenance/dev?off=true").status_code == 404 and client.post("/api/mp/dev/restart").status_code == 404
    assert set(client.get("/api/health?top=1").json()) == {"ok", "build", "game"}


def test_stranger_cannot_burn_someone_elses_limit(client, M, monkeypatch):
    """Лимит и очередь действий — по проверенной подписи: чужой id в запросе ничего не значит. Подделки видны владельцу."""
    told = []
    monkeypatch.setattr(M, "BOT_TOKEN", TOKEN)
    monkeypatch.setattr(M.guard, "alert", lambda text, **k: told.append(text))
    M.guard.players.state.clear()
    M.guard._forged.clear()
    fake = sign(777, token="1:X")
    codes = {client.post("/api/profile", json={"nickname": "Вор"}, headers={"X-Telegram-Init-Data": fake}).status_code for _ in range(60)}
    assert codes == {401} and "p:777" not in M.guard.players.state and told
    M.guard.ips.state.clear()


def test_ip_limit_does_not_trust_a_made_up_address(client, M):
    M.guard.ips.state.clear()
    codes = [client.get("/api/time", headers={"CF-Connecting-IP": "9.9.9.9", "X-Forwarded-For": f"1.1.1.{i % 250}"}).status_code
             for i in range(int(M.guard.IP_BURST) + 60)]
    assert 429 in codes
    M.guard.ips.state.clear()


def test_big_requests_and_headers(client, M):
    H = {"X-Telegram-Init-Data": "dev:1", "Content-Type": "application/json"}
    big = b'{"nickname": "' + b"a" * 100_000 + b'"}'
    assert client.post("/api/profile", content=big, headers=H).status_code == 413
    assert client.post("/api/profile", content=(big[i:i + 9000] for i in range(0, len(big), 9000)), headers=H).status_code == 413   # длину не назвал
    r = client.get("/")
    assert "script-src 'self'" in r.headers["content-security-policy"] and "frame-ancestors" in r.headers["content-security-policy"]
    for x in (r, client.get("/api/time"), client.get("/static/app.js")):
        assert x.headers["x-content-type-options"] == "nosniff" and "max-age" in x.headers["strict-transport-security"]
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


def test_no_secrets_in_the_repo():
    """Токены и пароли — только в настройках Render. Попал ключ в код — тест не пропустит."""
    files = subprocess.run(["git", "ls-files", "*.py", "*.js", "*.html", "*.json", "*.md", "*.yml", "*.txt", "*.css"], cwd=ROOT, capture_output=True, text=True).stdout.split("\n")
    bad = re.compile(r"\b\d{8,10}:[A-Za-z0-9_-]{35}\b|postgres(?:ql)?://\w+:(?!pw@|x@|p@)[^@\s\"']{6,}@(?!host|localhost)|\bsk_[A-Za-z0-9]{24,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\brnd_[A-Za-z0-9]{20,}|\bnapi_[A-Za-z0-9]{20,}|BEGIN [A-Z ]*PRIVATE KEY")
    for f in filter(None, files):
        path = ROOT / f
        if "vendor" not in f and path.exists():
            assert not bad.search(path.read_text("utf-8", "ignore")), f
    assert not any(os.path.basename(f).startswith(".env") for f in files)


NUMBERS = (-1, -10**6, 0, 10**9, 10**15, 10**30)


@needs_db
@pytest.mark.parametrize("n", NUMBERS)
def test_nobody_gets_rich_from_strange_numbers(client, M, player, n):
    """Во все действия игры шлём отрицательные и огромные числа: денег и машин прибавиться не должно, сервер падать — тоже."""
    from fastapi.routing import APIRoute
    from typing import get_args
    pid, h = player
    client.get("/api/state", headers=h)
    gifts = {"/api/bell", "/api/gifts/claim"}
    with M.db() as conn:
        conn.execute("UPDATE players SET balance=1000000 WHERE id=%s", (pid,))

    def fill(kind):
        kinds = get_args(kind) or (kind,)
        return n if int in kinds else [n] if any(get_args(k) == (int,) for k in kinds) else [] if any(str(k).startswith("list") for k in kinds) else True if bool in kinds else "x"

    def routes(items):
        for r in items:
            if isinstance(r, APIRoute):
                yield r
            else:
                yield from routes(getattr(getattr(r, "original_router", None) or getattr(r, "app", None), "routes", []) or [])
    seen, broken = 0, []
    for r in routes(M.app.routes):
        if "POST" not in r.methods or r.path in gifts or "/dev" in r.path or r.path.startswith("/tg/"):
            continue
        body = r.body_field.field_info.annotation if r.body_field else None
        data = {k: fill(f.annotation) for k, f in body.model_fields.items()} if hasattr(body, "model_fields") else None
        M.guard.players.state.clear(), M.guard.ips.state.clear()
        res = client.post(re.sub(r"\{[^}]+\}", str(n), r.path), json=data, headers=h)
        seen += 1
        if res.status_code >= 500:
            broken.append((r.path, data, res.text[:80]))
        with M.db() as conn:
            row = conn.execute("SELECT balance, (SELECT COUNT(*) FROM cars WHERE owner_id=%s) AS cars FROM players WHERE id=%s", (pid, pid)).fetchone()
        assert row["balance"] <= 1_000_000 and row["cars"] == 0, (r.path, data, dict(row))
    assert seen > 60, seen
    assert not broken, broken
