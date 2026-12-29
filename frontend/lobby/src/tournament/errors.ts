import { type MessageKey, formatList, reportI18nError, t } from "@/i18n";
import { OCCUPANCY } from "@/occupancy-errors";
import { PAGE_ERROR, TOURNAMENT_NOT_FOUND } from "@/tournament/state";

const TOURNAMENT_DELETED = "tournament_deleted";
const TOURNAMENT_FINISHED = "tournament_finished";

const TOURNAMENT_ERROR_CODES = [
    "chat_owner_only",
    "rate_limited",
    TOURNAMENT_NOT_FOUND,
    TOURNAMENT_DELETED,
    TOURNAMENT_FINISHED,
    OCCUPANCY.REPLACED_BY_NEW_CONNECTION,
    PAGE_ERROR.GAME_START_INVALID,
    PAGE_ERROR.PAGE_SETUP_FAILED,
] as const;

type TournamentErrorCode = (typeof TOURNAMENT_ERROR_CODES)[number];

function isTournamentErrorCode(code: unknown): code is TournamentErrorCode {
    return TOURNAMENT_ERROR_CODES.some((known) => known === code);
}

function tournamentErrorKey(code: TournamentErrorCode): MessageKey {
    return `tournament.error.${code}`;
}

function describeTournamentError(code: unknown): string {
    if (isTournamentErrorCode(code)) {
        return t(tournamentErrorKey(code));
    }
    reportI18nError(`tournament.error.${String(code)}`, "unknown tournament error code");
    return t("tournament.error.unknown");
}

const BOTS_UNAVAILABLE = "bots_unavailable";

const ROUND_REFUSAL_CODES = ["maintenance_mode", "players_in_game", "players_not_online"] as const;

type RoundRefusalCode = (typeof ROUND_REFUSAL_CODES)[number];

function isRoundRefusalCode(code: string): code is RoundRefusalCode {
    return ROUND_REFUSAL_CODES.some((known) => known === code);
}

function describeRoundRefusal(code: string, players: readonly string[]): string {
    if (isTournamentErrorCode(code)) {
        return t(tournamentErrorKey(code));
    }
    if (code === BOTS_UNAVAILABLE) {
        return t("tournament.round.refused.bots_unavailable");
    }
    if (!isRoundRefusalCode(code)) {
        return t("tournament.round.refused.unknown");
    }
    return code === "maintenance_mode"
        ? t("tournament.round.refused.maintenance_mode")
        : t(`tournament.round.refused.${code}`, { players: formatList(players) });
}

function describeUnstartedReason(code: string | undefined): string {
    if (code === "maintenance_mode") {
        return t("tournament.round.refused.maintenance_mode");
    }
    if (code === BOTS_UNAVAILABLE) {
        return t("tournament.round.refused.bots_unavailable");
    }
    return code === "game_server_full"
        ? t("tournament.round.refused.game_server_full")
        : t("tournament.round.try_again");
}

export {
    TOURNAMENT_DELETED,
    TOURNAMENT_ERROR_CODES,
    TOURNAMENT_FINISHED,
    describeRoundRefusal,
    describeTournamentError,
    describeUnstartedReason,
};
