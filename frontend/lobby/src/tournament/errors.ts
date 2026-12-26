import { type MessageKey, reportI18nError, t } from "@/i18n";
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

export { TOURNAMENT_DELETED, TOURNAMENT_ERROR_CODES, TOURNAMENT_FINISHED, describeTournamentError };
