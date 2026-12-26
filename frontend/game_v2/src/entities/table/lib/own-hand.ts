import { FULL_HAND, OWN_DRAWN_GAP, TILE_UNITS } from "./board-constants";

const HAND_TILES = 14;
const START_ROUNDING = 1;

interface OwnHandGaps {
    readonly tile: number;
    readonly drawn: number;
}

function wholePixelGaps(ow: number): OwnHandGaps {
    const tile = Math.max(1, Math.round(ow / TILE_UNITS));
    const tiles = HAND_TILES * ow + (HAND_TILES - 1) * tile;
    const roomLeft = Math.floor(FULL_HAND * ow - tiles) - START_ROUNDING;
    return { drawn: Math.min(Math.round(OWN_DRAWN_GAP * ow), roomLeft), tile };
}

function ownGapLengths(ow: number): [string, number][] {
    const { drawn, tile } = wholePixelGaps(ow);
    return [
        ["own-drawn-gap", drawn],
        ["own-gap", tile],
    ];
}

function ownTilesWidth(ow: number, tiles: number): number {
    return tiles * ow + (tiles - 1) * wholePixelGaps(ow).tile;
}

function ownHandWidth(ow: number): number {
    return ownTilesWidth(ow, HAND_TILES) + wholePixelGaps(ow).drawn;
}

function ownTileWithin(room: number, largest: number): number {
    let ow = largest;
    while (ow > 1 && ownHandWidth(ow) > room) {
        ow -= 1;
    }
    return ow;
}

export { HAND_TILES, ownGapLengths, ownHandWidth, ownTileWithin, ownTilesWidth, wholePixelGaps };
