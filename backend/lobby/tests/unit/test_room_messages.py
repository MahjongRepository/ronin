import pytest
from pydantic import ValidationError

from app.bot_pool import BotLevel
from app.rooms.messages import (
    LobbyChatMessage,
    LobbyStartGameMessage,
    parse_lobby_message,
)


class TestParseLobbyMessage:
    def test_parse_lobby_message__when_start_game__should_return_start_game_message(self):
        msg = parse_lobby_message('{"type": "start_game"}')
        assert isinstance(msg, LobbyStartGameMessage)
        assert msg.bots == {}

        assert msg.tsumogiri == 0

        msg = parse_lobby_message('{"type": "start_game", "bots": {"medium": 1, "hard": 1}, "tsumogiri": 1}')
        assert isinstance(msg, LobbyStartGameMessage)
        assert msg.bots == {BotLevel.MEDIUM: 1, BotLevel.HARD: 1}
        assert msg.tsumogiri == 1

        with pytest.raises(ValidationError, match="more seats than a room has open"):
            parse_lobby_message('{"type": "start_game", "bots": {"medium": 2, "hard": 2}}')

        with pytest.raises(ValidationError, match="more seats than a room has open"):
            parse_lobby_message('{"type": "start_game", "bots": {"hard": 1}, "tsumogiri": 3}')

        with pytest.raises(ValidationError, match="greater than or equal to 0"):
            parse_lobby_message('{"type": "start_game", "tsumogiri": -1}')

    def test_parse_lobby_message__when_multibyte_text_under_limit__should_accept(self):
        # Each CJK char is 3 bytes. ~1300 chars = ~3900 bytes, should be fine.
        text = "\u4e00" * 1000  # 3000 bytes
        raw = f'{{"type": "chat", "text": "{text}"}}'

        msg = parse_lobby_message(raw)
        assert isinstance(msg, LobbyChatMessage)

    def test_parse_lobby_message__when_multibyte_text_over_limit__should_reject(self):
        text = "\u4e00" * 1400  # 4200 bytes
        raw = f'{{"type": "chat", "text": "{text}"}}'
        with pytest.raises(ValueError, match="Message too large"):
            parse_lobby_message(raw)

    def test_parse_lobby_message__when_chat_has_control_characters__should_reject(self):
        with pytest.raises(ValidationError, match="control characters"):
            parse_lobby_message('{"type": "chat", "text": "hello\\u0000world"}')
