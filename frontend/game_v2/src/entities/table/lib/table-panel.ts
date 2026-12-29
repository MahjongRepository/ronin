import { type GameEndDisplayState, gameEndDisplay } from "@/entities/table/lib/game-end-display";
import {
    type GameStartDisplayState,
    replaySeatingDisplay,
    tableSeatingDisplay,
} from "@/entities/table/lib/game-start-display";
import { type RoundEndDisplayState, roundEndDisplay } from "@/entities/table/lib/round-end-display";
import { type BoardMotionCue } from "@/entities/table/model/board-types";
import { seatEntry } from "@/entities/table/model/helpers";
import { type TableState } from "@/entities/table/model/types";
import { assertNever } from "@/shared/lib";
import { ABORTIVE_DRAW_TYPE } from "@/shared/protocol";

/** How long a held result's panel stays hidden once it appears over the board, before it fades in. */
export const HELD_PANEL_DELAY_MS = 1500;
export const BRIEFLY_HELD_PANEL_DELAY_MS = 300;

/**
 * How a round's result shows: `held` opens after a pause, so the move that ended the round and its call are seen
 * first, then stages its first showing, and `held_briefly` after a shorter one, on Turbo; `staged` stages it from a short fade at once; `settled` shows it final.
 */
export type ResultPresentation = "held" | "held_briefly" | "staged" | "settled";

/**
 * A panel over the table's board: the seating (a live game's opening screen, a replay's start), a round's result at a
 * page as its presentation says, or the game's end.
 */
export type TablePanel =
    | { readonly kind: "seating"; readonly display: GameStartDisplayState }
    | {
          readonly kind: "result";
          readonly display: RoundEndDisplayState;
          readonly presentation: ResultPresentation;
      }
    | { readonly kind: "game_end"; readonly display: GameEndDisplayState };

export type FadingPanel = "round_result" | "standings";

export interface PanelFade {
    readonly panel: FadingPanel | null;
    readonly resultGaveWayToPlay: boolean;
    readonly snaps: boolean;
}

function fadingPanel(shownKind: string | undefined): FadingPanel | null {
    if (shownKind === "result") {
        return "round_result";
    }
    return shownKind === "game_end" ? "standings" : null;
}

export function panelFade(shownKind: string | undefined, mode: BoardMotionCue["mode"]): PanelFade {
    return {
        panel: fadingPanel(shownKind),
        resultGaveWayToPlay: shownKind === undefined && (mode === "step" || mode === "observe"),
        snaps: mode === "reset",
    };
}

/** How long a result shown as `presentation` stays hidden before it fades in, on its first showing; null shows it final. */
export function resultHoldMs(presentation: ResultPresentation): number | null {
    switch (presentation) {
        case "held": {
            return HELD_PANEL_DELAY_MS;
        }
        case "held_briefly": {
            return BRIEFLY_HELD_PANEL_DELAY_MS;
        }
        case "staged": {
            return 0;
        }
        case "settled": {
            return null;
        }
        default: {
            return assertNever(presentation);
        }
    }
}

/** How long the panel stays hidden before it fades in, on its first showing; null for a panel shown without a fade. */
export function panelHoldMs(panel: TablePanel | null): number | null {
    return panel?.kind === "result" ? resultHoldMs(panel.presentation) : null;
}

/** How a view reads the table's panel: from whose seat, at which result page, and how a result shows. */
export interface TablePanelView {
    /** The viewer's seat, which the game's end marks; null in a replay. */
    readonly viewerSeat: number | null;
    /** The server's furiten flag for the viewer's own hand, which its shown hand in a result may take; false in a replay. */
    readonly viewerFuriten: boolean;
    /** The seat at the board's bottom, which a result's seats are placed around. */
    readonly bottomSeat: number;
    /** The page of a round's result shown; one out of range shows the nearest. */
    readonly page: number;
    /** The game's last result still shows over the game's end (the live game's, until the player dismisses it). */
    readonly overGameEnd: boolean;
    readonly resultPresentation: ResultPresentation;
}

/**
 * Whether `seat`'s own riichi declaration ended the round (the fourth riichi; its declarer is the table's current
 * seat). The server sends no furiten after a discard that ends the round, so its flag then tells the hand before it.
 */
function endedByOwnRiichi(table: TableState, seat: number): boolean {
    return (
        table.roundEndResult?.draw?.kind === ABORTIVE_DRAW_TYPE.FOUR_RIICHI &&
        table.currentPlayerSeat === seat
    );
}

function showsRoundResult(
    table: TableState,
    { overGameEnd }: Pick<TablePanelView, "overGameEnd">,
): boolean {
    return table.phase === "round_ended" || (table.phase === "game_ended" && overGameEnd);
}

export function tableUnpaidUnderResult(
    table: TableState,
    view: Pick<TablePanelView, "overGameEnd">,
): TableState {
    const { roundEndResult } = table;
    if (roundEndResult === null || !showsRoundResult(table, view)) {
        return table;
    }
    return {
        ...table,
        players: table.players.map((player) => ({
            ...player,
            score: seatEntry(roundEndResult.scoresBeforePayment, player.seat),
        })),
        riichiSticks: roundEndResult.riichiSticksBeforePayment,
    };
}

function resultPanel(table: TableState, view: TablePanelView): TablePanel | null {
    if (!showsRoundResult(table, view) || table.roundEndResult === null) {
        return null;
    }
    return {
        display: roundEndDisplay(
            { ...table, result: table.roundEndResult },
            {
                bottomSeat: view.bottomSeat,
                page: view.page,
                viewer:
                    view.viewerSeat === null
                        ? null
                        : {
                              isFuriten:
                                  view.viewerFuriten && !endedByOwnRiichi(table, view.viewerSeat),
                              seat: view.viewerSeat,
                          },
            },
            table.hasAkadora,
        ),
        kind: "result",
        presentation: view.resultPresentation,
    };
}

/**
 * The panel a table shows over its board: the round's result once it ends; the game's end once the game does, unless
 * the view still shows the last round's result over it. Null before the first deal and while a round plays.
 */
export function tablePanel(table: TableState, view: TablePanelView): TablePanel | null {
    const result = resultPanel(table, view);
    if (result !== null) {
        return result;
    }
    const end = gameEndDisplay(table, view.viewerSeat);
    return end === null ? null : { display: end, kind: "game_end" };
}

/** The seating of the round on a dealt live table from the viewer's seat, the live game's opening screen. */
export function tableSeatingPanel(table: TableState, viewerSeat: number | null): TablePanel {
    return { display: tableSeatingDisplay(table, viewerSeat), kind: "seating" };
}

/**
 * The seating a replay opens on, from its table as the game started: the starting scores, no seat the reader's, the
 * seat its board is seen from marked.
 */
export function replaySeatingPanel(startTable: TableState, viewpointSeat: number): TablePanel {
    return { display: replaySeatingDisplay(startTable, viewpointSeat), kind: "seating" };
}
