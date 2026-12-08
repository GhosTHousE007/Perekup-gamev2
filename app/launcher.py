
import asyncio
from contextlib import suppress

from app.main import app
from app.telegram_admin import create_dispatcher


@app.on_event("startup")
async def start_telegram_bot():
    bot, dp = create_dispatcher()

    app.state.telegram_bot = bot
    app.state.telegram_dispatcher = dp

    app.state.telegram_polling_task = asyncio.create_task(
        dp.start_polling(
            bot,
            allowed_updates=dp.resolve_used_update_types(),
            handle_signals=False,
            close_bot_session=False,
        )
    )

    print("[TELEGRAM BOT OK] polling started")


@app.on_event("shutdown")
async def stop_telegram_bot():
    task = getattr(app.state, "telegram_polling_task", None)
    bot = getattr(app.state, "telegram_bot", None)

    if task:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task

    if bot:
        await bot.session.close()

    print("[TELEGRAM BOT STOPPED]")
