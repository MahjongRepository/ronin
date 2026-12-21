import { type TemplateResult, html, nothing } from "lit-html";

import { type NorthTile, SEAT_TURNS, type SeatPosition } from "@/entities/table/model/board-types";
import { Tile } from "@/entities/tile";

const FIRST_NORTH_LOWEST_ON_SCREEN: ReadonlySet<SeatPosition> = new Set(["bottom", "right"]);

function coversTheTileAbove(seat: SeatPosition, index: number, count: number): boolean {
    return (seat === "left" && index > 0) || (seat === "right" && index < count - 1);
}

function Norths(
    seat: SeatPosition,
    norths: readonly NorthTile[],
    sourceNorth: number | undefined,
): TemplateResult {
    const turn = SEAT_TURNS[seat];
    return html`<div class="board-area board-norths board-norths--${seat}" data-area="${seat}-norths">
        <div class="board-norths__frame"><div class="norths">${norths.map(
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

export { Norths };
