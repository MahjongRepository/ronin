import { type TemplateResult, html, nothing } from "lit-html";

import { MELD_SLOTS, type MeldTile } from "@/entities/tile/lib/meld-tiles";
import { type SeatTurn } from "@/entities/tile/lib/tile-body";
import { unevenMeldTurn } from "@/entities/tile/lib/uneven-turn";

import { Tile, type TileLayout, lyingSlotStyle } from "./tile";

interface MeldLayout {
    readonly turn?: SeatTurn;
    readonly onTable?: boolean;
    /** The meld is an open offer's source, which nothing marks. */
    readonly source?: boolean;
}

function tileLayout({ turn }: MeldLayout, sideways: boolean, joined = false): TileLayout {
    return { joined, lay: "lying", sideways, turn };
}

function unevenLay({ onTable }: MeldLayout, tileId: number | undefined, place: number): TileLayout {
    return onTable === true ? { unevenTurnDegrees: unevenMeldTurn(tileId ?? 0, place) } : {};
}

function slotWrapperStyle(layout: MeldLayout, paint: string | typeof nothing): string {
    const slot = lyingSlotStyle(tileLayout(layout, true));
    return paint === nothing ? slot : `${paint}; ${slot}`;
}

/**
 * A kan's stacked pair: on the bottom and top strips one tile lies on screen below the other, laid against its edge
 * and painted over it; on a side strip they lie side by side, joined only as the whole slot is, the right one painted
 * last.
 */
interface MeldSlot {
    readonly index: number;
    readonly beside: boolean;
    readonly joined: boolean;
    readonly paint: string | typeof nothing;
}

function StackedTile(
    tile: Extract<MeldTile, { kind: "stacked" }>,
    layout: MeldLayout,
    { beside, index, joined, paint }: MeldSlot,
): TemplateResult {
    const across = layout.turn === 90 || layout.turn === 270;
    const lower = layout.turn === 180 ? "top" : "bottom";
    function joinedPart(part: "bottom" | "top"): boolean {
        return joined || (!across && part === lower);
    }
    function partLayout(part: "bottom" | "top"): TileLayout {
        return {
            ...tileLayout(layout, true, joinedPart(part)),
            beside: beside && !across && part !== lower,
            ...(part === "bottom"
                ? unevenLay(layout, tile.bottomId, index)
                : unevenLay(layout, tile.topId, index + MELD_SLOTS)),
        };
    }
    const bottom = html`<span class="meld-tile-stacked-bottom meld-tile-sideways" data-tile-id=${tile.bottomId ?? ""}>${Tile(tile.bottom, "face", partLayout("bottom"))}</span>`;
    const topLayout = { ...partLayout("top"), upended: tile.added };
    const top = html`<span class="meld-tile-stacked-top meld-tile-sideways" data-tile-id=${tile.topId ?? ""}>${Tile(tile.top, "face", topLayout)}</span>`;
    const parts = layout.turn === 90 || layout.turn === 180 ? [bottom, top] : [top, bottom];
    return html`<span class="meld-tile meld-tile-stacked" style=${slotWrapperStyle(layout, paint)}>${parts}</span>`;
}

function MeldTileView(tile: MeldTile, layout: MeldLayout, slot: MeldSlot): TemplateResult {
    const { beside, index, joined, paint } = slot;
    if (tile.kind === "stacked") {
        return StackedTile(tile, layout, slot);
    }
    const uneven = unevenLay(layout, tile.tileId, index);
    switch (tile.kind) {
        case "upright": {
            return html`<span class="meld-tile" style=${paint} data-tile-id=${tile.tileId ?? ""}>${Tile(tile.face, "face", { ...tileLayout(layout, false, joined), ...uneven })}</span>`;
        }
        case "sideways": {
            return html`<span class="meld-tile meld-tile-sideways" style=${slotWrapperStyle(layout, paint)} data-tile-id=${tile.tileId ?? ""}>${Tile(tile.face, "face", { ...tileLayout(layout, true, joined), beside: beside && layout.turn === 180, ...uneven })}</span>`;
        }
        case "facedown": {
            return html`<span class="meld-tile" style=${paint} data-tile-id=${tile.tileId ?? ""}>${Tile(tile.face, "back", { ...tileLayout(layout, false, joined), ...uneven })}</span>`;
        }
    }
}

function paintOrder({ turn }: MeldLayout, index: number, count: number) {
    return turn === 180 || turn === 270 ? `z-index: ${count - index}` : nothing;
}

/** Whether a side strip's meld tile lies against the edge of the tile above it on screen, painted over it. */
function joinedInMeld({ turn }: MeldLayout, index: number, count: number): boolean {
    if (turn === 90) {
        return index > 0;
    }
    return turn === 270 && index < count - 1;
}

/** Whether a top or bottom seat's meld tile has another to its left on the screen, both hung or stood on one line. */
function hasTileOnScreenLeft({ turn }: MeldLayout, index: number, count: number): boolean {
    return turn === 180 ? index < count - 1 : (turn ?? 0) === 0 && index > 0;
}

/** Render a meld from its laid tiles (`meldTiles` lays a recorded meld out), faces like a hand's and a river's. */
function Meld(tiles: readonly MeldTile[], layout: MeldLayout = {}): TemplateResult {
    return html`<span class="meld${layout.source === true ? " meld--source" : ""}"
        >${tiles.map((tile, index) =>
            MeldTileView(tile, layout, {
                beside: hasTileOnScreenLeft(layout, index, tiles.length),
                index,
                joined: joinedInMeld(layout, index, tiles.length),
                paint: paintOrder(layout, index, tiles.length),
            }),
        )}</span
    >`;
}

export { Meld };
export type { MeldLayout };
