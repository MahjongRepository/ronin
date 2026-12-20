import { FOUR_PLAYER } from "./four-player";
import { SANMA } from "./sanma";
import { type GameMode } from "./types";

export const GAME_MODES: readonly GameMode[] = [FOUR_PLAYER, SANMA];

const SANMA_WIRE_VALUE = 1;

export function gameModeOf(wireValue: number | undefined): GameMode {
    if (wireValue === undefined) {
        return FOUR_PLAYER;
    }
    if (wireValue === SANMA_WIRE_VALUE) {
        return SANMA;
    }
    throw new RangeError(`Unknown game mode: ${wireValue}`);
}

export function gameModeOfStoredType(storedGameType: string): GameMode {
    return (
        GAME_MODES.find(({ storedGameTypes }) => storedGameTypes.includes(storedGameType)) ??
        FOUR_PLAYER
    );
}
