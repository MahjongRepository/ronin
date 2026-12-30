import { type TemplateResult, html, nothing } from "lit-html";
import { guard } from "lit-html/directives/guard.js";

import { type TileCounts } from "@/entities/table/model/board-types";
import { FlatTile } from "@/entities/tile";

import { TileCountsFrame } from "./tile-counts-frame";
import { FuritenLabel, NoYakuLabel } from "./wait-labels";

export function TileCountsPanel({ heading, isFuriten, tiles }: TileCounts): TemplateResult {
    const showsNoYaku = tiles.some(({ lacksYaku }) => lacksYaku === true);
    return html`<div class="board-tile-counts">
        ${guard([], TileCountsFrame)}
        ${heading === undefined && !isFuriten && !showsNoYaku ? nothing : html`<div class="board-tile-counts__heading">${heading}${showsNoYaku ? NoYakuLabel() : nothing}${isFuriten ? FuritenLabel() : nothing}</div>`}
        <div class="board-tile-counts__tiles">${tiles.map(
            ({ face, lacksYaku, left }) =>
                html`<div class="board-tile-counts__tile${lacksYaku === true ? " board-wait-tile--no-yaku" : ""}">${FlatTile(face)}<span class="board-tile-counts__left">${left}</span></div>`,
        )}</div>
    </div>`;
}
