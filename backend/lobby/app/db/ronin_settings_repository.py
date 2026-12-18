from __future__ import annotations

from functools import partial
from typing import TYPE_CHECKING

from app.dal.ronin_settings_repository import RoninSettingsRepository

if TYPE_CHECKING:
    import sqlite3

    from app.db.connection import Database


class SqliteRoninSettingsRepository(RoninSettingsRepository):
    """
    SQLite implementation of RoninSettingsRepository: the one row of ``ronin_settings``, which its migration inserts.

    Every read goes to the database, because the operator's CLI writes the row from another process.
    """

    def __init__(self, db: Database) -> None:
        self._db = db

    async def is_maintenance_mode(self) -> bool:
        """
        Return whether maintenance mode is on: no new room or game may be created.
        """
        return await self._db.submit_read(_select_maintenance_mode)

    async def set_maintenance_mode(self, *, enabled: bool) -> None:
        """
        Turn maintenance mode on or off.
        """
        await self._db.submit_write(partial(_update_maintenance_mode, enabled=enabled))


def _select_maintenance_mode(conn: sqlite3.Connection) -> bool:
    row = conn.execute("SELECT maintenance_mode FROM ronin_settings WHERE id = 1").fetchone()
    return bool(row[0])


def _update_maintenance_mode(conn: sqlite3.Connection, *, enabled: bool) -> None:
    conn.execute("UPDATE ronin_settings SET maintenance_mode = ? WHERE id = 1", (int(enabled),))
