import { type TemplateResult, html, nothing } from "lit-html";
import { guard } from "lit-html/directives/guard.js";

import { type TileCounts } from "@/entities/table/model/board-types";
import { FlatTile } from "@/entities/tile";

import { FuritenLabel } from "./furiten-label";
import { NoYakuLabel } from "./no-yaku-label";
import { TileCountsFrame } from "./tile-counts-frame";

export function TileCountsPanel({ heading, isFuriten, tiles }: TileCounts): TemplateResult {
    return html`<div class="board-tile-counts">
        ${guard([], TileCountsFrame)}
        ${heading === undefined && !isFuriten ? nothing : html`<div class="board-tile-counts__heading">${heading}${isFuriten ? FuritenLabel() : nothing}</div>`}
        <div class="board-tile-counts__tiles">${tiles.map(
            ({ face, lacksYaku, left }) =>
                html`<div class="board-tile-counts__tile">${lacksYaku === true ? NoYakuLabel() : nothing}${FlatTile(face)}<span class="board-tile-counts__left">${left}</span></div>`,
        )}</div>
    </div>`;
}
