import { type MessageKey, reportI18nError, t } from "@/i18n";
import { describeOccupancyError } from "@/occupancy-errors";
import { PAGE_ERROR, UNKNOWN_GAME_TYPE } from "@/ranked/state";

const RANKED_ERROR_TEXT: ReadonlyMap<string, MessageKey> = new Map([
    ["bots_unavailable", "lobby.error.bots_unavailable"],
    ["game_server_error", "room.error.game_server_error"],
    ["game_server_full", "room.error.game_server_full"],
    ["game_server_unavailable", "room.error.game_server_unavailable"],
    ["internal_error", "room.error.internal_error"],
    ["maintenance_mode", "room.error.maintenance_mode"],
    ["player_in_game", "ranked.error.player_in_game"],
    [PAGE_ERROR.GAME_START_INVALID, "room.error.game_start_invalid"],
    [UNKNOWN_GAME_TYPE, "ranked.error.unknown_game_type"],
]);

export function describeRankedError(code: string): string {
    const key = RANKED_ERROR_TEXT.get(code);
    if (key !== undefined) {
        return t(key);
    }
    const occupancyText = describeOccupancyError(code);
    if (occupancyText !== null) {
        return occupancyText;
    }
    reportI18nError(`ranked.error.${code}`, "unknown ranked error code");
    return t("ranked.error.unknown");
}
