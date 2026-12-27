import { seatPosition } from "@/entities/table/lib/seat-position";
import {
    type BoardCallout,
    type CalloutKind,
    type SeatPosition,
} from "@/entities/table/model/board-types";
import { type TableEvent, type TableState } from "@/entities/table/model/types";
import { RIVER_ROWS, RIVER_ROW_SIZE } from "@/entities/tile";
import { type Seating } from "@/shared/game-mode";
import { type MessageKey, t } from "@/shared/i18n";
import { ABORTIVE_DRAW_TYPE, MELD_TYPE, type MeldType, ROUND_RESULT_TYPE } from "@/shared/protocol";

/** A call made by one seat on a table move. */
export type Call =
    | { readonly kind: Exclude<CalloutKind, "riichi">; readonly seat: number }
    | { readonly kind: "riichi"; readonly seat: number; readonly riverIndex: number };

type MeldCallKind = Extract<CalloutKind, "chi" | "kan" | "pon">;

/**
 * Where a call's chip lies over its caller's river, in the river's frame (along its rows in river tiles, away from the
 * centre in river rows): a top or bottom river's chip centred along its rows; a side river's, upright and wider than
 * the river, from its outer edge inward, clear of the decisions beside it.
 */
export const CALLOUT_SPOTS: Readonly<Record<SeatPosition, readonly [number, number]>> = {
    bottom: [3, 1.5],
    left: [3, 4],
    right: [3, 4],
    top: [3, 2.5],
};

export interface RiichiSpot {
    readonly screenSideOfTile: "above" | "below";
    readonly rowOrSideColumn: number;
}

export const RIICHI_ROWS_OR_SIDE_COLUMNS: Readonly<Record<SeatPosition, number>> = {
    bottom: RIVER_ROWS["run-on"],
    left: RIVER_ROW_SIZE,
    right: RIVER_ROW_SIZE,
    top: RIVER_ROWS["run-on"],
};

const MID_COLUMN = RIVER_ROW_SIZE / 2;

export function riichiSpot(position: SeatPosition, riverIndex: number): RiichiSpot {
    if (position === "top" || position === "bottom") {
        const row = Math.min(
            RIICHI_ROWS_OR_SIDE_COLUMNS[position] - 1,
            Math.floor(riverIndex / RIVER_ROW_SIZE),
        );
        const towardHand = row === 0;
        return {
            rowOrSideColumn: row,
            screenSideOfTile: towardHand === (position === "bottom") ? "below" : "above",
        };
    }
    const column = riverIndex % RIVER_ROW_SIZE;
    const overLaterTiles = column < MID_COLUMN;
    return {
        rowOrSideColumn: column,
        screenSideOfTile: overLaterTiles === (position === "left") ? "below" : "above",
    };
}

/** How long a call shows by its seat, live or in a replay: the board's callout plays its whole animation, a fade last, in this time. */
export const CALLOUT_MS = 1200;

/** A win's call (ron, tsumo), after which the round's result waits until it has been seen. */
export function isWinCall({ kind }: { readonly kind: CalloutKind }): boolean {
    return kind === "ron" || kind === "tsumo";
}

const CALLOUT_LABELS: Readonly<Record<CalloutKind, MessageKey>> = {
    chi: "game.call.chi",
    kan: "game.call.kan",
    kyuushu: "game.call.abort",
    nuki: "game.call.nuki",
    pon: "game.call.pon",
    riichi: "game.call.riichi",
    ron: "game.call.ron",
    tsumo: "game.call.tsumo",
};

const MELD_CALLS: Readonly<Record<MeldType, MeldCallKind>> = {
    [MELD_TYPE.ADDED_KAN]: "kan",
    [MELD_TYPE.CHI]: "chi",
    [MELD_TYPE.CLOSED_KAN]: "kan",
    [MELD_TYPE.OPEN_KAN]: "kan",
    [MELD_TYPE.PON]: "pon",
};

const NO_CALLS: readonly Call[] = [];

/** The calls a round's result makes: each winner's ron or tsumo, or the three rons that drew the round. */
function resultCalls(table: TableState): readonly Call[] {
    const result = table.roundEndResult;
    if (result === null) {
        return NO_CALLS;
    }
    if (result.draw !== null) {
        const { kind, declarerSeat, ronSeats } = result.draw;
        if (kind === ABORTIVE_DRAW_TYPE.TRIPLE_RON) {
            return ronSeats.map((seat) => ({ kind: "ron", seat }));
        }
        return kind === ABORTIVE_DRAW_TYPE.NINE_TERMINALS && declarerSeat !== null
            ? [{ kind: "kyuushu", seat: declarerSeat }]
            : NO_CALLS;
    }
    const kind = result.resultType === ROUND_RESULT_TYPE.TSUMO ? "tsumo" : "ron";
    return result.winners.map((winner) => ({ kind, seat: winner.seat }));
}

function lastUnclaimedRiverIndex(table: TableState, seat: number): number {
    const discards = table.players[seat]?.discards ?? [];
    return Math.max(0, discards.filter((discard) => discard.claimed !== true).length - 1);
}

export function eventCalls(event: TableEvent, after: TableState): readonly Call[] | null {
    switch (event.type) {
        case "meld": {
            return [{ kind: MELD_CALLS[event.meldType], seat: event.callerSeat }];
        }
        case "discard": {
            return event.isRiichi
                ? [
                      {
                          kind: "riichi",
                          riverIndex: lastUnclaimedRiverIndex(after, event.seat),
                          seat: event.seat,
                      },
                  ]
                : NO_CALLS;
        }
        case "nuki": {
            return [{ kind: "nuki", seat: event.seat }];
        }
        case "round_end": {
            return resultCalls(after);
        }
        case "round_started":
        case "draw":
        case "draw_notice":
        case "game_end": {
            return NO_CALLS;
        }
        default: {
            return null;
        }
    }
}

/** The calls as the board shows them, each at its seat's position from the seat at the bottom. */
export function boardCallouts(
    calls: readonly Call[],
    bottomSeat: number,
    seating: Seating,
): BoardCallout[] {
    return calls.map((call) => {
        const shown = {
            label: t(CALLOUT_LABELS[call.kind]),
            position: seatPosition(seating, bottomSeat, call.seat),
        };
        return call.kind === "riichi"
            ? { ...shown, kind: call.kind, riverIndex: call.riverIndex }
            : { ...shown, kind: call.kind };
    });
}
