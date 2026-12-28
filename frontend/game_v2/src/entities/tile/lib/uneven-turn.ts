const UNEVEN_TURN_MOST = 2.6;

const TILE_MIX = 2_654_435_761;
const PLACE_MIX = 2_246_822_507;
const UINT32_MOST = 4_294_967_295;

function scrambled(value: number): number {
    const once = Math.imul(value ^ (value >>> 15), 739_982_445);
    const twice = Math.imul(once ^ (once >>> 12), 695_872_825);
    return (twice ^ (twice >>> 15)) >>> 0;
}

function unevenTurn(tileId: number, place: number): number {
    const seed = Math.imul(tileId + 1, TILE_MIX) ^ Math.imul(place + 1, PLACE_MIX);
    const share = (scrambled(seed) / UINT32_MOST) * 2 - 1;
    return Math.round(share * UNEVEN_TURN_MOST * 100) / 100;
}

export { unevenTurn };
