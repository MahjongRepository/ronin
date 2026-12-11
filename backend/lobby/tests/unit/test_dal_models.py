from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.dal.models import AccountType, Character, Player


class TestPlayerValidation:
    def test_player__when_human_has_empty_password_hash__should_reject(self):
        with pytest.raises(ValidationError, match="password hash"):
            Player(
                user_id="u1",
                username="alice",
                password_hash="",
                account_type=AccountType.HUMAN,
            )

    def test_player__when_bot_has_no_api_key_hash__should_reject(self):
        with pytest.raises(ValidationError, match="api_key_hash"):
            Player(
                user_id="b1",
                username="bot",
                password_hash="!",
                account_type=AccountType.BOT,
                api_key_hash=None,
            )


GAME_SERVER_LIVE_GOLDEN = (
    Path(__file__).resolve().parents[3] / "game_v2" / "internal" / "wire" / "testdata" / "live-protocol-golden.json"
)


def test_character__should_match_the_game_server_catalogue():
    catalogue = json.loads(GAME_SERVER_LIVE_GOLDEN.read_text())["characters"]

    assert {str(c.value): c.name.lower() for c in Character} == {k: v["name"] for k, v in catalogue.items()}
