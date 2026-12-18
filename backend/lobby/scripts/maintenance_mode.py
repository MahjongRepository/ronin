import argparse
import asyncio

from app.auth.settings import AuthSettings
from app.db import Database, SqliteRoninSettingsRepository


async def main() -> None:
    parser = argparse.ArgumentParser(
        description="Turn maintenance mode on or off: while on, no new room or game is created and the lobby says so."
    )
    parser.add_argument("state", choices=["on", "off", "status"])
    args = parser.parse_args()

    db = Database(AuthSettings().database_path)
    await db.open()

    try:
        repo = SqliteRoninSettingsRepository(db)
        if args.state != "status":
            await repo.set_maintenance_mode(enabled=args.state == "on")
        enabled = await repo.is_maintenance_mode()
    finally:
        await db.close()

    print(f"Maintenance mode is {'on' if enabled else 'off'}")


if __name__ == "__main__":
    asyncio.run(main())
