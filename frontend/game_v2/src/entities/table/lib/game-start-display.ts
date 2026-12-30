import { formatPoints } from "@/entities/table/lib/round-end-display";
import { formatRoundName, roundName } from "@/entities/table/lib/round-name";
import { windLetter, windName } from "@/entities/table/lib/wind-name";
import { type TableState } from "@/entities/table/model/types";
import { type GameMode } from "@/shared/game-mode";
import { type MessageKey, t } from "@/shared/i18n";
import { GAME_TYPE, type GameType, WIND, seatDistance } from "@/shared/protocol";

import { type RankedStakesDisplay, rankedSeatName, rankedStakesDisplay } from "./ranked";

const GAME_TYPE_NAMES: Readonly<Record<GameType, MessageKey>> = {
    [GAME_TYPE.HANCHAN]: "game.type.hanchan",
    [GAME_TYPE.TONPUSEN]: "game.type.tonpuu",
};

/** A seat at the table: its seat wind, its player, and whether it deals, is the viewer's or AI. */
export interface GameStartSeat {
    readonly seat: number;
    readonly wind: string;
    readonly windName: string;
    readonly name: string;
    readonly isDealer: boolean;
    readonly isViewer: boolean;
    readonly isAiPlayer: boolean;
    readonly rankOrBotLevel: string | null;
    /** Whether a replay's board is seen from the seat; never on a live seating. */
    readonly isViewpoint: boolean;
    /** The seat's score where the view knows it (a dealt round's, a replay's first deal's); else null. */
    readonly score: string | null;
}

/** The seating: the game's length where known, the round, and the seats in wind order. */
export interface GameStartDisplayState {
    readonly gameType: string | null;
    readonly round: string;
    readonly seats: readonly GameStartSeat[];
    readonly rankedStakes: RankedStakesDisplay | null;
}

/** Whose seating a view reads: the round's dealer (East), the viewer's seat, and whether the scores show. */
interface SeatingView {
    readonly dealer: number;
    readonly viewerSeat: number | null;
    readonly viewpointSeat: number | null;
    readonly scored: boolean;
}

/** The seats in wind order from the dealer's seat round, each scored where the view shows scores. */
function seatsInWindOrder(
    table: TableState,
    { dealer, scored, viewerSeat, viewpointSeat }: SeatingView,
): GameStartSeat[] {
    function windOf(seat: number): number {
        return seatDistance(dealer, seat, table.mode);
    }
    const ranked = table.options?.ranked ?? null;
    return table.players
        .toSorted((first, second) => windOf(first.seat) - windOf(second.seat))
        .map((player) => ({
            isAiPlayer: player.isAiPlayer,
            isDealer: player.seat === dealer,
            isViewer: player.seat === viewerSeat,
            isViewpoint: player.seat === viewpointSeat,
            name: player.name,
            rankOrBotLevel: ranked === null ? null : rankedSeatName(ranked, player.seat),
            score: scored ? formatPoints(player.score) : null,
            seat: player.seat,
            wind: windLetter(windOf(player.seat)),
            windName: windName(windOf(player.seat)),
        }));
}

/** The game's length alone, whatever its mode. */
export function gameLengthName({ gameType }: TableState): string | null {
    return gameType === null ? null : t(GAME_TYPE_NAMES[gameType]);
}

export function gameTypeName(table: TableState): string | null {
    const name = gameName(table.mode, table.gameType);
    return name === null || (table.options?.ranked ?? null) === null
        ? name
        : `${t("ranked.title")} · ${name}`;
}

function gameName({ nameKey }: GameMode, gameType: GameType | null): string | null {
    if (gameType === null) {
        return null;
    }
    const length = t(GAME_TYPE_NAMES[gameType]);
    if (nameKey === null) {
        return length;
    }
    return gameType === GAME_TYPE.HANCHAN ? t(nameKey) : `${t(nameKey)} · ${length}`;
}

/**
 * The seating of the round on a dealt live table from the viewer's seat: the round with its honba, the seats in wind
 * order from its dealer and their scores now.
 */
export function tableSeatingDisplay(
    table: TableState,
    viewerSeat: number | null,
): GameStartDisplayState {
    return {
        gameType: gameTypeName(table),
        rankedStakes: rankedStakesDisplay(table, viewerSeat),
        round: formatRoundName(table.roundWind, table.roundInWind, table.honbaSticks),
        seats: seatsInWindOrder(table, {
            dealer: table.dealerSeat,
            scored: true,
            viewerSeat,
            viewpointSeat: null,
        }),
    };
}

/**
 * The seating a replay opens on, from its table as the game started at its first deal's scores: each seat's starting
 * score shown, no seat the reader's, the seat at the board's bottom its viewpoint.
 */
export function replaySeatingDisplay(
    table: TableState,
    viewpointSeat: number,
): GameStartDisplayState {
    return {
        gameType: gameTypeName(table),
        rankedStakes: null,
        round: roundName(WIND.EAST, 1),
        seats: seatsInWindOrder(table, {
            dealer: table.firstDealerSeat,
            scored: true,
            viewerSeat: null,
            viewpointSeat,
        }),
    };
}

export function observeSeatingDisplay(
    players: readonly string[],
    mode: GameMode,
    gameType: GameType | null,
): GameStartDisplayState {
    return {
        gameType: gameName(mode, gameType),
        rankedStakes: null,
        round: roundName(WIND.EAST, 1),
        seats: players.map((name, wind) => ({
            isAiPlayer: false,
            isDealer: wind === 0,
            isViewer: false,
            isViewpoint: false,
            name,
            rankOrBotLevel: null,
            score: null,
            seat: wind,
            wind: windLetter(wind),
            windName: windName(wind),
        })),
    };
}
