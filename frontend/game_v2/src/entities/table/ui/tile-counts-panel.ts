import { type TemplateResult, html, nothing } from "lit-html";

import { type TileCounts } from "@/entities/table/model/board-types";
import { FlatTile } from "@/entities/tile";
import { t } from "@/shared/i18n";

export function TileCountsPanel({ heading, tiles }: TileCounts): TemplateResult {
    return html`<div class="board-tile-counts">
        ${heading === undefined ? nothing : html`<div class="board-tile-counts__heading">${heading}</div>`}
        <div class="board-tile-counts__tiles">${tiles.map(
            ({ face, left }) =>
                html`<div class="board-tile-counts__tile">${FlatTile(face)}<span class="board-tile-counts__left">${heading === undefined ? t("analysis.tiles_left", { count: left }) : left}</span></div>`,
        )}</div>
    </div>`;
}
