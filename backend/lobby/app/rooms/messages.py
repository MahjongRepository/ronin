from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field, TypeAdapter, model_validator

from app.bot_pool import BotLevel
from app.chat_messages import LobbyChatMessage, decode_client_frame
from app.rooms.models import TOTAL_SEATS


class LobbySetReadyMessage(BaseModel):
    type: Literal["set_ready"]
    ready: bool


class LobbyLeaveRoomMessage(BaseModel):
    type: Literal["leave_room"]


class LobbyKickPlayerMessage(BaseModel):
    type: Literal["kick_player"]
    player_name: str = Field(min_length=1)


class LobbyStartGameMessage(BaseModel):
    """
    The owner's start: the bots picked per level and the open seats picked as tsumogiri bots.

    Together they must name every open seat, which the start checks against the room; here their total is only bounded
    by the most seats a room can have open. ``quick`` marks the home page's bot shortcut, whose game leaves no follow
    room.
    """

    type: Literal["start_game"]
    bots: dict[BotLevel, Annotated[int, Field(ge=0, le=TOTAL_SEATS - 1)]] = Field(default_factory=dict)
    tsumogiri: Annotated[int, Field(ge=0, le=TOTAL_SEATS - 1)] = 0
    quick: bool = False

    @model_validator(mode="after")
    def _fit_the_open_seats(self) -> LobbyStartGameMessage:
        if sum(self.bots.values()) + self.tsumogiri > TOTAL_SEATS - 1:
            msg = "bots ask for more seats than a room has open"
            raise ValueError(msg)

        return self


LobbyClientMessage = Annotated[
    LobbySetReadyMessage | LobbyChatMessage | LobbyLeaveRoomMessage | LobbyStartGameMessage | LobbyKickPlayerMessage,
    Field(discriminator="type"),
]

_lobby_message_adapter: TypeAdapter[LobbyClientMessage] = TypeAdapter(LobbyClientMessage)


def parse_lobby_message(
    raw: str,
) -> LobbyClientMessage:
    """
    Parse and validate a raw JSON string into a typed lobby message.

    Raise ``json.JSONDecodeError`` for malformed JSON, ``ValidationError`` for an invalid message and a plain
    ``ValueError`` for one over the size limit.
    """
    return _lobby_message_adapter.validate_python(decode_client_frame(raw))
