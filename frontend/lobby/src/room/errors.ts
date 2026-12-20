import { type MessageKey, reportI18nError, t } from "@/i18n";
import { OCCUPANCY, type OccupancyText, describeOccupancyError } from "@/occupancy-errors";
import { PAGE_ERROR } from "@/room/state";

const ROOM_EXPIRED = "room_expired";
const KICKED_FROM_ROOM = "kicked_from_room";
const ROOM_TRANSITIONING = "room_transitioning";

const ROOM_OCCUPANCY_TEXT: OccupancyText = {
    [OCCUPANCY.ALREADY_IN_ROOM]: "room.occupancy.already_in_room",
    [OCCUPANCY.REPLACED_BY_NEW_CONNECTION]: "room.occupancy.replaced_by_new_connection",
};

const ROOM_ERROR_CODES = [
    "bots_unavailable",
    "game_server_error",
    "game_server_full",
    "game_server_unavailable",
    "internal_error",
    "invalid_kick_target",
    KICKED_FROM_ROOM,
    "maintenance_mode",
    "not_all_ready",
    "not_in_room",
    "not_owner",
    "owner_cannot_ready",
    "player_in_game",
    "rate_limited",
    ROOM_EXPIRED,
    "room_full",
    "room_not_found",
    "seats_changed",
    PAGE_ERROR.GAME_START_INVALID,
    PAGE_ERROR.JOIN_RETRIES_EXHAUSTED,
    PAGE_ERROR.PAGE_SETUP_FAILED,
    ROOM_TRANSITIONING,
] as const;

type RoomErrorCode = (typeof ROOM_ERROR_CODES)[number];

function isRoomErrorCode(code: unknown): code is RoomErrorCode {
    return ROOM_ERROR_CODES.some((known) => known === code);
}

function roomErrorKey(code: RoomErrorCode): MessageKey {
    return `room.error.${code}`;
}

function describeRoomError(code: unknown): string {
    if (isRoomErrorCode(code)) {
        return t(roomErrorKey(code));
    }
    const occupancyText = describeOccupancyError(code, ROOM_OCCUPANCY_TEXT);
    if (occupancyText !== null) {
        return occupancyText;
    }
    reportI18nError(`room.error.${String(code)}`, "unknown room error code");
    return t("room.error.unknown");
}

export { KICKED_FROM_ROOM, ROOM_ERROR_CODES, ROOM_EXPIRED, ROOM_TRANSITIONING, describeRoomError };
