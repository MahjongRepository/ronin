import { FlatTile } from "@ronin/shared/flat-tile";
import { type TileFace } from "@ronin/shared/tile-faces";
import { restoreTileLabels } from "@ronin/shared/tile-labels";
import { restoreTileSet } from "@ronin/shared/tile-set";
import { followTileSprite } from "@ronin/shared/tile-sprite";
import { type WindScript, restoreWindScript } from "@ronin/shared/winds";
import { type TemplateResult, html, nothing } from "lit-html";

export interface TileButtonState {
    readonly answered?: boolean;
    readonly hint?: string;
    readonly labels?: WindScript;
    readonly mark?: "right" | "wrong" | null;
    readonly pressed?: boolean;
}

const TILE_LABEL_ATTRIBUTES = ["data-tile-labels", "data-winds"];

export function followTiles(redraw: () => void): () => void {
    restoreWindScript();
    restoreTileLabels();
    restoreTileSet();
    const stopSprite = followTileSprite();
    const labels = new MutationObserver(redraw);
    labels.observe(document.documentElement, { attributeFilter: TILE_LABEL_ATTRIBUTES });
    return () => {
        stopSprite();
        labels.disconnect();
    };
}

export function tileButton(
    face: TileFace,
    press: () => void,
    { answered = false, hint, labels, mark, pressed }: TileButtonState = {},
): TemplateResult {
    return html`<button
        type="button"
        class="lobby-tile-button"
        title=${hint ?? nothing}
        data-mark=${mark ?? nothing}
        aria-pressed=${pressed === undefined ? nothing : String(pressed)}
        aria-disabled=${answered ? "true" : nothing}
        @click=${press}
    >
        ${FlatTile(face, labels)}
    </button>`;
}
