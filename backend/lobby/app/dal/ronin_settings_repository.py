from abc import ABC, abstractmethod


class RoninSettingsRepository(ABC):
    """
    Abstract interface for the server-wide settings an operator switches from the shell.
    """

    @abstractmethod
    async def is_maintenance_mode(self) -> bool: ...

    @abstractmethod
    async def set_maintenance_mode(self, *, enabled: bool) -> None: ...
