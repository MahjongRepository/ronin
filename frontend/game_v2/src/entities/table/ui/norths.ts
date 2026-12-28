import { type TemplateResult, html, nothing } from "lit-html";

import { type NorthTile, SEAT_TURNS, type SeatPosition } from "@/entities/table/model/board-types";
import { Tile, unevenMeldTurn } from "@/entities/tile";

/**
 * A seat's set-aside Norths: one tile's place at the far end of its melds, kept from the round's start, every North laid
 * on the last, and from the second on their count in its corner. The tiles speak for themselves, so the count is not read out.
 */
function Norths(
    seat: SeatPosition,
    norths: readonly NorthTile[],
    sourceNorth: number | undefined,
): TemplateResult {
    const turn = SEAT_TURNS[seat];
    const pileTurn = unevenMeldTurn(norths[0]?.tileId ?? 0, 0);
    return html`<div class="board-norths board-norths--${seat}" data-area="${seat}-norths">
        <div class="norths">${norths.map(({ face, tileId }) => {
            const isSource = tileId !== undefined && tileId === sourceNorth;
            return html`<span class="norths__tile${isSource ? " norths__tile--source" : ""}" data-tile-id=${tileId ?? ""}>${Tile(face, "face", { turn, unevenTurnDegrees: pileTurn })}</span>`;
        })}</div>
        ${norths.length > 1 ? html`<span class="board-norths__count" aria-hidden="true">×${norths.length}</span>` : nothing}
    </div>`;
}

const TOP_RACK_PAIR = 2;

/**
 * A rack's Norths are painted left to right and top to bottom on the screen, as every group of tiles: the right rack
 * fills upward, the top one leftward, and a second line of the top one lies below the first.
 */
function rackPaintOrder(seat: SeatPosition, index: number, count: number) {
    const fromEnd = count - index;
    if (seat === "right" || (seat === "top" && index < TOP_RACK_PAIR)) {
        return `z-index: ${fromEnd}`;
    }
    return seat === "top"
        ? `z-index: calc(${fromEnd} + (var(--geo-norths-top-rows, 1) - 1) * ${count})`
        : nothing;
}

function coversTheTileAbove(seat: SeatPosition, index: number, count: number): boolean {
    return (seat === "left" && index > 0) || (seat === "right" && index < count - 1);
}

/** A seat's set-aside Norths side by side in a rack by its plate, filled from its owner's left. */
function NorthRack(
    seat: SeatPosition,
    norths: readonly NorthTile[],
    sourceNorth: number | undefined,
): TemplateResult {
    const turn = SEAT_TURNS[seat];
    return html`<div class="board-area board-rack board-rack--${seat}" data-area="${seat}-norths">
        <div class="board-rack__frame"><div class="norths">${norths.map(
            ({ face, tileId }, index) => {
                const joined = coversTheTileAbove(seat, index, norths.length);
                const beside = seat === "right" && index > 0;
                const paint = rackPaintOrder(seat, index, norths.length);
                const isSource = tileId !== undefined && tileId === sourceNorth;
                return html`<span class="norths__tile${isSource ? " norths__tile--source" : ""}" style=${paint} data-tile-id=${tileId ?? ""}>${Tile(face, "face", { beside, joined, turn, unevenTurnDegrees: unevenMeldTurn(tileId ?? 0, index) })}</span>`;
            },
        )}</div></div>
    </div>`;
}

export { NorthRack, Norths };
