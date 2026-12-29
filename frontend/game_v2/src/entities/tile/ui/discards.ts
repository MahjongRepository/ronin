import { html, nothing } from "lit-html";

import { RIVER_ROWS, RIVER_ROW_SIZE, type RiverOverflow } from "@/entities/tile/lib/river-shape";
import { type SeatTurn, TILE_BOX_ASPECT } from "@/entities/tile/lib/tile-body";
import { type TileFace } from "@/entities/tile/lib/tile-utils";
import { unevenTurn } from "@/entities/tile/lib/uneven-turn";
import { assertNever } from "@/shared/lib";

import { Tile, lyingSlotStyle } from "./tile";

interface DiscardTile {
    readonly tileId?: number;
    readonly tsumogiri?: boolean;
    face: TileFace;
    riichi?: boolean;
    /** The table's latest discard, still where it fell. */
    last?: boolean;
}

/** The row a discard lies in: six to a row, the last row taking every tile past the full ones. */
function rowOf(index: number, overflow: RiverOverflow): number {
    return Math.min(RIVER_ROWS[overflow] - 1, Math.floor(index / RIVER_ROW_SIZE));
}

interface RowsPlace {
    readonly rowIndex: number;
    readonly rowsAfter: number;
    readonly rowLength: number;
    readonly tilesAfter: number;
}

/** A tile is painted after its neighbours to the left and above on the screen, so its shadow never falls on a tile. */
function rowsPaintOrder(
    turn: SeatTurn,
    { rowIndex, rowLength, rowsAfter, tilesAfter }: RowsPlace,
): string | typeof nothing {
    switch (turn) {
        case 0: {
            return nothing;
        }
        case 90: {
            return `z-index: ${rowsAfter + 1}`;
        }
        case 180: {
            return `z-index: ${rowsAfter * rowLength + tilesAfter + 1}`;
        }
        case 270: {
            return `z-index: ${rowIndex * rowLength + tilesAfter + 1}`;
        }
        default: {
            return assertNever(turn);
        }
    }
}

/**
 * Whether a discard lies against the edge of a tile above it on screen, painted over it: a later row's tile under any
 * tile of the row before on the bottom river, the rows nearer the centre on the top one, sideways tiles counted at
 * their width, and along a side river's row every tile but the one its paint order leaves uncovered. The latest
 * discard lies apart from every other.
 */
function joinedInRows(
    turn: SeatTurn,
    rows: readonly (readonly DiscardTile[])[],
    { index, rowIndex }: Readonly<Record<"index" | "rowIndex", number>>,
): boolean {
    return (
        rows[rowIndex]?.[index]?.last !== true &&
        tilesAbove(turn, rows, { index, rowIndex }).some((above) => above.last !== true)
    );
}

function tilesAbove(
    turn: SeatTurn,
    rows: readonly (readonly DiscardTile[])[],
    { index, rowIndex }: Readonly<Record<"index" | "rowIndex", number>>,
): readonly DiscardTile[] {
    const row = rows[rowIndex] ?? [];
    switch (turn) {
        case 0: {
            return tilesAcross(rows[rowIndex - 1] ?? [], row, index);
        }
        case 180: {
            return tilesAcross(rows[rowIndex + 1] ?? [], row, index);
        }
        case 270: {
            return row.slice(index + 1, index + 2);
        }
        case 90: {
            return row.slice(Math.max(index - 1, 0), index);
        }
        default: {
            return assertNever(turn);
        }
    }
}

/** The tiles of a neighbouring row that reach over the width the tile at `index` of `row` takes. */
function tilesAcross(
    neighbours: readonly DiscardTile[],
    row: readonly DiscardTile[],
    index: number,
): readonly DiscardTile[] {
    const start = rowSpan(row.slice(0, index));
    const end = rowSpan(row.slice(0, index + 1));
    return neighbours.filter(
        (_tile, at) =>
            rowSpan(neighbours.slice(0, at)) < end && rowSpan(neighbours.slice(0, at + 1)) > start,
    );
}

function rowSpan(tiles: readonly DiscardTile[]): number {
    const sideways = tiles.filter((tile) => tile.riichi === true).length;
    return tiles.length - sideways + sideways * TILE_BOX_ASPECT;
}

/**
 * Whether an earlier discard's body borders this one where the latest discard moves apart: the tile before it along a
 * side river's row, or any tile of the row before that a top or bottom river's row reaches under it, sideways tiles
 * counted at their width.
 */
function bordersEarlierTile(
    turn: SeatTurn,
    rows: readonly (readonly DiscardTile[])[],
    { index, rowIndex }: Readonly<Record<"index" | "rowIndex", number>>,
): boolean {
    if (turn === 90 || turn === 270) {
        return index > 0;
    }
    const start = rowSpan((rows[rowIndex] ?? []).slice(0, index));
    return start < rowSpan(rows[rowIndex - 1] ?? []);
}

/** Whether a tile has another to its left on the screen, which its shadow's lower left corner would touch. */
function hasTileOnScreenLeft(
    turn: SeatTurn,
    rows: readonly (readonly DiscardTile[])[],
    { index, rowIndex }: Readonly<Record<"index" | "rowIndex", number>>,
): boolean {
    if (turn === 90) {
        return index < (rows[rowIndex + 1]?.length ?? 0);
    }
    if (turn === 270) {
        return rowIndex > 0;
    }
    return turn === 0 && index > 0 && rows[rowIndex]?.[index]?.riichi === true;
}

function riichiSlotStyle(turn: SeatTurn, paint: string | typeof nothing): string {
    const slot = lyingSlotStyle({ turn });
    return paint === nothing ? slot : `${paint}; ${slot}`;
}

/** Render a player's discard pile as rows of six, past three rows as `overflow` says. */
function Discards(
    tiles: readonly DiscardTile[],
    overflow: RiverOverflow = "run-on",
    turn: SeatTurn = 0,
) {
    const rows: DiscardTile[][] = [];
    for (const [index, tile] of tiles.entries()) {
        const row = rowOf(index, overflow);
        rows[row] = [...(rows[row] ?? []), tile];
    }

    const rowLength = Math.max(...rows.map((row) => row.length));

    return html`<span class="discards"
        >${rows.map(
            (row, rowIndex) =>
                html`<span class="discard-row"
                    >${row.map((t, index) => {
                        const classes = ["discard-tile"];
                        if (t.riichi) {
                            classes.push("discard-tile-riichi");
                        }
                        if (t.last) {
                            classes.push("discard-tile--last");
                            if (bordersEarlierTile(turn, rows, { index, rowIndex })) {
                                classes.push("discard-tile--bordered");
                            }
                        }
                        const order = rowsPaintOrder(turn, {
                            rowIndex,
                            rowLength,
                            rowsAfter: rows.length - 1 - rowIndex,
                            tilesAfter: row.length - 1 - index,
                        });
                        const paint = t.riichi === true ? riichiSlotStyle(turn, order) : order;
                        const beside = hasTileOnScreenLeft(turn, rows, { index, rowIndex });
                        const joined = joinedInRows(turn, rows, { index, rowIndex });
                        return html`<span class="${classes.join(" ")}" style=${paint} data-tile-id=${t.tileId ?? ""} data-tsumogiri=${t.tsumogiri === true}>${Tile(t.face, "face", { beside, joined, sideways: t.riichi === true, turn, unevenTurnDegrees: unevenTurn(t.tileId ?? 0, rowIndex * RIVER_ROW_SIZE + index), unturnedSlot: true })}</span>`;
                    })}</span
                >`,
        )}</span
    >`;
}

export { Discards };
export type { DiscardTile };
