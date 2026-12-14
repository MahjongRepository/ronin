import { type PlayerState, type TableState } from "@/entities/table/model/types";
import { type MessageKey, formatNumber, t } from "@/shared/i18n";

import { gameTypeName } from "./game-start-display";
import { formatPoints } from "./round-end-display";

export type ResultTone = "positive" | "negative" | "even";

/** A seat at the game's end, the seats in placement order. */
export interface GameEndSeat {
    readonly placement: string;
    readonly name: string;
    /** The final score, the leftover riichi sticks included. */
    readonly score: string;
    /** The uma/oka-adjusted result, in thousands: "+42.0". */
    readonly result: string;
    readonly resultTone: ResultTone;
    readonly isViewer: boolean;
    readonly isAiPlayer: boolean;
}

/**
 * The game's end as the seating panel shows it: the game's length and the seats in placement order with their places,
 * scores and uma/oka results.
 */
export interface GameEndDisplayState {
    readonly gameType: string | null;
    readonly seats: readonly GameEndSeat[];
}

const PLACEMENTS: readonly MessageKey[] = [
    "game.summary.rank_1",
    "game.summary.rank_2",
    "game.summary.rank_3",
    "game.summary.rank_4",
];

function placementName(place: number): string {
    const key = PLACEMENTS[place - 1];
    return key === undefined ? t("game.summary.rank_other", { rank: place }) : t(key);
}

function tone(value: number): ResultTone {
    if (value > 0) {
        return "positive";
    }
    return value < 0 ? "negative" : "even";
}

function formatResult(finalScore: number): string {
    const digits = formatNumber(Math.abs(finalScore), {
        maximumFractionDigits: 1,
        minimumFractionDigits: 1,
    });
    if (finalScore > 0) {
        return `+${digits}`;
    }
    return finalScore < 0 ? `−${digits}` : digits;
}

function playerAt(players: readonly PlayerState[], seat: number): PlayerState | undefined {
    return players.find((player) => player.seat === seat);
}

function nameAt(players: readonly PlayerState[], seat: number): string {
    return playerAt(players, seat)?.name ?? t("game.seat.fallback_name", { seat });
}

/**
 * The end of a table whose game ended, read from `viewerSeat` (the live player's seat, none in a replay): the seats in
 * placement order with their places, scores and uma/oka results as the server gave them. Null before the
 * game ends.
 */
export function gameEndDisplay(
    table: TableState,
    viewerSeat: number | null,
): GameEndDisplayState | null {
    const end = table.gameEndResult;
    if (table.phase !== "game_ended" || end === null) {
        return null;
    }
    return {
        gameType: gameTypeName(table),
        seats: end.standings.map((standing) => ({
            isAiPlayer: playerAt(table.players, standing.seat)?.isAiPlayer ?? false,
            isViewer: standing.seat === viewerSeat,
            name: nameAt(table.players, standing.seat),
            placement: placementName(standing.place),
            result: formatResult(standing.finalScore),
            resultTone: tone(standing.finalScore),
            score: formatPoints(standing.score),
        })),
    };
}
