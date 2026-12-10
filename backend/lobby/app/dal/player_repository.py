from __future__ import annotations

from abc import ABC, abstractmethod
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Sequence

    from app.dal.models import Character, Player


class PlayerRepository(ABC):
    """
    Abstract interface for player persistence.

    Implementations can use SQLite, PostgreSQL, etc.
    """

    @abstractmethod
    async def create_player(self, player: Player) -> None: ...

    @abstractmethod
    async def set_api_key_hash(self, user_id: str, api_key_hash: str) -> None: ...

    @abstractmethod
    async def set_admin(self, user_id: str, *, is_admin: bool) -> None: ...

    @abstractmethod
    async def set_character(self, user_id: str, character: Character) -> None: ...

    @abstractmethod
    async def get_characters(self, user_ids: Sequence[str]) -> dict[str, Character]: ...

    @abstractmethod
    async def get_by_username(self, username: str) -> Player | None: ...

    @abstractmethod
    async def get_by_api_key_hash(self, api_key_hash: str) -> Player | None: ...
