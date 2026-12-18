from __future__ import annotations

from typing import TYPE_CHECKING

from app.db.connection import Database
from app.db.ronin_settings_repository import SqliteRoninSettingsRepository

if TYPE_CHECKING:
    from pathlib import Path


async def test_maintenance_mode__when_fresh_database_switched_on_then_off__should_read_back_each_state(tmp_path: Path):
    db = Database(tmp_path / "test.db")
    await db.open()
    repo = SqliteRoninSettingsRepository(db)
    try:
        fresh = await repo.is_maintenance_mode()
        await repo.set_maintenance_mode(enabled=True)
        switched_on = await repo.is_maintenance_mode()
        await repo.set_maintenance_mode(enabled=False)
        switched_off = await repo.is_maintenance_mode()
    finally:
        await db.close()

    assert (fresh, switched_on, switched_off) == (False, True, False)
