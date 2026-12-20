import { type TemplateResult, html } from "lit-html";

import { NORTHS_IN_ROW, type NorthsSeat } from "@/entities/table/lib/board-geometry-norths";
import { type NorthTile, SEAT_TURNS } from "@/entities/table/model/board-types";
import { Tile, joinedInRows, rowsPaintOrder } from "@/entities/tile";

function rackRows(norths: readonly NorthTile[], inRow: number): (readonly NorthTile[])[] {
    const edgeRow = norths.slice(0, inRow);
    const innerRow = norths.slice(inRow);
    return [innerRow, edgeRow].filter((row) => row.length > 0);
}

function Norths(
    seat: NorthsSeat,
    norths: readonly NorthTile[],
    sourceNorth: number | undefined,
): TemplateResult {
    const turn = SEAT_TURNS[seat];
    const rows = rackRows(norths, NORTHS_IN_ROW[seat]);
    return html`<div class="board-area board-norths board-norths--${seat}" data-area="${seat}-norths">
        <div class="board-norths__frame"><div class="norths">${rows.map(
            (row, rowIndex) =>
                html`<div class="norths__row">${row.map(({ face, tileId }, index) => {
                    const paint = rowsPaintOrder(turn, {
                        rowsAfter: rows.length - 1 - rowIndex,
                        tilesAfter: row.length - 1 - index,
                    });
                    const joined = joinedInRows(turn, rows, { index, rowIndex });
                    const isSource = tileId !== undefined && tileId === sourceNorth;
                    return html`<span class="norths__tile${isSource ? " norths__tile--source" : ""}" style=${paint} data-tile-id=${tileId ?? ""}>${Tile(face, "face", { joined, turn })}</span>`;
                })}</div>`,
        )}</div></div>
    </div>`;
}

export { Norths };
