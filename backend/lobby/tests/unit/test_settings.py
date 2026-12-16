import pytest
from pydantic import ValidationError

from app.settings import LobbyServerSettings, parse_string_list


class TestLobbyServerSettings:
    def test_lobby_server_settings__when_deployment_values_unset__should_raise_for_each(self, monkeypatch):
        for name in (
            "LOBBY_ALLOWED_HOSTS",
            "LOBBY_GAME_SERVER_URL",
            "LOBBY_GAME_SERVER_WS_URL",
            "LOBBY_REPLAY_DIR",
            "LOBBY_METRICS_DB_PATH",
            "LOBBY_WS_ALLOWED_ORIGIN",
            "AUTH_INTERNAL_API_SECRET",
        ):
            monkeypatch.delenv(name)

        with pytest.raises(ValidationError) as exc_info:
            LobbyServerSettings()

        missing = {error["loc"][0] for error in exc_info.value.errors() if error["type"] == "missing"}
        assert missing == {
            "allowed_hosts",
            "game_server_url",
            "game_server_ws_url",
            "replay_dir",
            "metrics_db_path",
            "ws_allowed_origin",
            "AUTH_INTERNAL_API_SECRET",
        }

    @pytest.mark.parametrize(
        ("env_name", "value"),
        [
            ("LOBBY_GAME_SERVER_URL", "ws://game:8711"),
            ("LOBBY_GAME_SERVER_WS_URL", "https://ronin.example"),
            ("LOBBY_GAME_SERVER_URL", "game:8711"),
            ("LOBBY_GAME_SERVER_URL", "http://"),
            ("LOBBY_GAME_SERVER_URL", "http://game:8711/api"),
            ("LOBBY_GAME_SERVER_WS_URL", "wss://ronin.example/ws"),
            ("LOBBY_GAME_SERVER_WS_URL", "wss://ronin.example?a=1"),
            ("LOBBY_GAME_SERVER_URL", "http://user:secret@game:8711"),
            ("LOBBY_GAME_SERVER_URL", "http://ga me:8711"),
            ("LOBBY_GAME_SERVER_URL", "http://game:not-a-port"),
            ("LOBBY_GAME_SERVER_URL", "http://game:65536"),
            ("LOBBY_GAME_SERVER_WS_URL", "wss://ronin.example:bad"),
            ("LOBBY_GAME_SERVER_WS_URL", "wss://ronin.example:65536"),
        ],
    )
    def test_lobby_server_settings__when_game_server_url_malformed__should_raise(self, monkeypatch, env_name, value):
        monkeypatch.setenv(env_name, value)
        with pytest.raises(ValidationError, match=env_name.removeprefix("LOBBY_").lower()):
            LobbyServerSettings()

    def test_lobby_server_settings__when_game_server_urls_have_trailing_slash__should_strip_it(self, monkeypatch):
        monkeypatch.setenv("LOBBY_GAME_SERVER_URL", "http://game:8711/")
        monkeypatch.setenv("LOBBY_GAME_SERVER_WS_URL", "wss://ronin.example/")
        settings = LobbyServerSettings()
        assert (settings.game_server_url, settings.game_server_ws_url) == ("http://game:8711", "wss://ronin.example")

    def test_lobby_server_settings__when_game_client_v2_dev_url_not_an_origin__should_raise(self, monkeypatch):
        monkeypatch.setenv("LOBBY_GAME_CLIENT_V2_DEV_URL", "http://localhost:5175/game-assets/v2")
        with pytest.raises(ValidationError, match="game_client_v2_dev_url"):
            LobbyServerSettings()

    def test_lobby_server_settings__when_cors_origins_csv__should_parse_list(self, monkeypatch):
        monkeypatch.setenv("LOBBY_CORS_ORIGINS", "http://x.com,http://y.com")
        settings = LobbyServerSettings()
        assert settings.cors_origins == ["http://x.com", "http://y.com"]

    def test_lobby_server_settings__when_cors_origins_empty__should_raise_validation_error(self, monkeypatch):
        monkeypatch.setenv("LOBBY_CORS_ORIGINS", "")
        with pytest.raises(ValidationError, match="cors_origins"):
            LobbyServerSettings()


class TestParseStringList:
    def test_parse_string_list__when_json_array_string__should_return_items(self):
        result = parse_string_list('["http://a.com","http://b.com"]')
        assert result == ["http://a.com", "http://b.com"]

    def test_parse_string_list__when_comma_separated_with_whitespace__should_strip_items(self):
        result = parse_string_list("http://a.com , http://b.com")
        assert result == ["http://a.com", "http://b.com"]

    def test_parse_string_list__when_empty_string__should_raise(self):
        with pytest.raises(ValueError, match="must not be empty"):
            parse_string_list("")

    def test_parse_string_list__when_invalid_json__should_raise(self):
        with pytest.raises(ValueError, match="Invalid JSON array"):
            parse_string_list("[not valid json")

    def test_parse_string_list__when_json_array_has_non_strings__should_raise(self):
        with pytest.raises(ValueError, match="must be an array of strings"):
            parse_string_list('["http://a.com", 123]')

    def test_parse_string_list__when_json_array_empty__should_raise(self):
        with pytest.raises(ValueError, match="must not be empty"):
            parse_string_list("[]")

    def test_parse_string_list__when_list_empty__should_raise(self):
        with pytest.raises(ValueError, match="must not be empty"):
            parse_string_list([])

    def test_parse_string_list__when_comma_separated_has_empty_segments__should_skip_them(self):
        result = parse_string_list("http://a.com,,http://b.com,")
        assert result == ["http://a.com", "http://b.com"]

    def test_parse_string_list__when_only_commas__should_raise(self):
        with pytest.raises(ValueError, match="must not be empty"):
            parse_string_list(",,,,")

    def test_parse_string_list__when_allow_empty_and_list_empty__should_return_empty(self):
        assert parse_string_list([], allow_empty=True) == []

    def test_parse_string_list__when_allow_empty_and_json_array_empty__should_return_empty(self):
        assert parse_string_list("[]", allow_empty=True) == []

    def test_parse_string_list__when_allow_empty_and_only_commas__should_return_empty(self):
        assert parse_string_list(",", allow_empty=True) == []

    def test_parse_string_list__when_allow_empty_and_empty_string__should_raise(self):
        with pytest.raises(ValueError, match="must not be empty"):
            parse_string_list("", allow_empty=True)
