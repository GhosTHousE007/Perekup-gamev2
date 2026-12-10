# Бот теперь запускается внутри app/main.py (функция lifespan).
# Этот файл оставлен, чтобы старая команда запуска
# `uvicorn app.launcher:app` продолжала работать.

from app.main import app  # noqa: F401
