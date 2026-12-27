import { type TemplateResult, html, nothing } from "lit-html";

import { type NorthTile, SEAT_TURNS, type SeatPosition } from "@/entities/table/model/board-types";
import { Tile } from "@/entities/tile";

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
    return html`<div class="board-norths board-norths--${seat}" data-area="${seat}-norths">
        <div class="norths">${norths.map(({ face, tileId }) => {
            const isSource = tileId !== undefined && tileId === sourceNorth;
            return html`<span class="norths__tile${isSource ? " norths__tile--source" : ""}" data-tile-id=${tileId ?? ""}>${Tile(face, "face", { turn })}</span>`;
        })}</div>
        ${norths.length > 1 ? html`<span class="board-norths__count" aria-hidden="true">×${norths.length}</span>` : nothing}
    </div>`;
}

/** The seats whose first North lies lowest on the screen, so each next one goes under the one before it. */
const FIRST_NORTH_LOWEST_ON_SCREEN: ReadonlySet<SeatPosition> = new Set(["bottom", "right"]);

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
                const paint = FIRST_NORTH_LOWEST_ON_SCREEN.has(seat)
                    ? `z-index: ${norths.length - index}`
                    : nothing;
                const isSource = tileId !== undefined && tileId === sourceNorth;
                return html`<span class="norths__tile${isSource ? " norths__tile--source" : ""}" style=${paint} data-tile-id=${tileId ?? ""}>${Tile(face, "face", { joined, turn })}</span>`;
            },
        )}</div></div>
    </div>`;
}

export { NorthRack, Norths };
