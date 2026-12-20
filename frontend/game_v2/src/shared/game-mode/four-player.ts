import { type GameMode } from "./types";

const TILE_KIND_COUNT = 34;
const SUIT_SIZE = 9;
const EAST_KIND = 27;
const NORTH_KIND = 30;
const HAKU_KIND = 31;
const CHUN_KIND = 33;

const TILE_KINDS = Array.from({ length: TILE_KIND_COUNT }, (_unused, kind) => kind);

function nextDoraKind(indicatorKind: number): number {
    if (indicatorKind < EAST_KIND) {
        const rankIndex = indicatorKind % SUIT_SIZE;
        return indicatorKind - rankIndex + ((rankIndex + 1) % SUIT_SIZE);
    }
    if (indicatorKind === NORTH_KIND) {
        return EAST_KIND;
    }
    return indicatorKind === CHUN_KIND ? HAKU_KIND : indicatorKind + 1;
}

export const FOUR_PLAYER: GameMode = {
    doraKindByIndicatorKind: TILE_KINDS.map(nextDoraKind),
    honbaPoints: 300,
    id: "four_player",
    isExportableForReview: true,
    nameKey: null,
    placeCount: 4,
    riichiStickPoints: 1000,
    screenSlotsByTurnDistance: ["bottom", "right", "top", "left"],
    seatCount: 4,
    setsNorthsAside: false,
    storedGameTypes: ["hanchan", "tonpusen"],
    tileKinds: TILE_KINDS,
};
