import pytest
from pydantic import ValidationError

from app.auth.settings import AuthSettings


class TestAuthSettings:
    def test_auth_settings__when_deployment_values_unset__should_raise_for_each(self, monkeypatch):
        monkeypatch.delenv("AUTH_GAME_TICKET_SECRET")
        monkeypatch.delenv("AUTH_DATABASE_PATH")
        with pytest.raises(ValidationError) as exc_info:
            AuthSettings()

        missing = {error["loc"][0] for error in exc_info.value.errors() if error["type"] == "missing"}
        assert missing == {"game_ticket_secret", "database_path"}
