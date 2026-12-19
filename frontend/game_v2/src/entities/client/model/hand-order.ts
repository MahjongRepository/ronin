import { type BoardPlayerDisplay, type TableState } from "@/entities/table";
import { type HandTile } from "@/entities/tile";

import { type DiscardPreview, projectedTable } from "./discard-preview";
import { type LiveClient } from "./types";

/**
 * The order the player laid their hand's row in, for the deal it names: once set the row keeps it, a kept draw joining
 * at its right end, until the player turns sorting back on or the next deal comes sorted.
 */
export interface HandOrder {
    readonly deal: string;
    readonly tileIds: readonly number[];
}

export function dealOf(table: TableState): string {
    return `${table.gameId}/${table.roundNumber}`;
}

/**
 * The viewer's row as the board shows it, from the table as a sent discard not yet answered leaves it: every tile but
 * the draw that stands apart, sorted.
 */
function sortedRow(state: LiveClient, preview: DiscardPreview | null): number[] {
    const table = preview === null ? state.table : projectedTable(state.table, preview);
    const viewer = table.players.find((player) => player.seat === state.viewerSeat);
    if (viewer === undefined) {
        return [];
    }
    return viewer.tiles
        .filter((tileId) => tileId !== viewer.drawnTileId)
        .toSorted((first, second) => first - second);
}

/** The player's order for the deal on the table; null while the hand sorts itself. */
export function currentHandOrder(state: LiveClient, order: HandOrder | null): HandOrder | null {
    return order?.deal === dealOf(state.table) ? order : null;
}

/** The order of the row the player laid by hand, for the deal on the table. */
export function arrangedHandOrder(state: LiveClient, tileIds: readonly number[]): HandOrder {
    return { deal: dealOf(state.table), tileIds };
}

/** Sorting turned off, which freezes the row as it shows, or on, which sorts it again. */
export function toggledAutoSort(
    state: LiveClient,
    order: HandOrder | null,
    preview: DiscardPreview | null,
): HandOrder | null {
    return currentHandOrder(state, order) === null
        ? arrangedHandOrder(state, sortedRow(state, preview))
        : null;
}

/**
 * The order once the table moved on: gone with its deal, and with the tiles that joined the row as it shows (a kept
 * draw, a sent discard's kept draw already) at its right end, so a later one never lands before them. A tile that
 * left keeps its place in the order, so a refused discard comes back where it was; the row shows only what it holds.
 */
export function settledHandOrder(
    state: LiveClient,
    order: HandOrder | null,
    preview: DiscardPreview | null,
): HandOrder | null {
    const current = currentHandOrder(state, order);
    if (current === null) {
        return null;
    }
    const placed = new Set(current.tileIds);
    const joined = sortedRow(state, preview).filter((tileId) => !placed.has(tileId));
    return joined.length === 0 ? current : { ...current, tileIds: [...current.tileIds, ...joined] };
}

/**
 * The viewer's row laid in the player's order: its tiles in that order, then any it does not name yet (one the
 * shown table's discard preview put in the row) as the mapper sorted them.
 */
export function arrangedHand(
    player: BoardPlayerDisplay,
    order: HandOrder | null,
): BoardPlayerDisplay {
    if (order === null) {
        return player;
    }
    const byId = new Map(
        player.hand.flatMap((tile): [number, HandTile][] =>
            tile.tileId === undefined ? [] : [[tile.tileId, tile]],
        ),
    );
    const placed = order.tileIds.flatMap((tileId) => {
        const tile = byId.get(tileId);
        return tile === undefined ? [] : [tile];
    });
    const named = new Set(order.tileIds);
    const rest = player.hand.filter((tile) => tile.tileId === undefined || !named.has(tile.tileId));
    return { ...player, hand: [...placed, ...rest] };
}
