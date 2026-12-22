import { FOUR_PLAYER } from "./four-player";
import { SANMA } from "./sanma";
import { GAME_LENGTHS, type GameLength, type GameMode } from "./types";

export const GAME_MODES: readonly GameMode[] = [FOUR_PLAYER, SANMA];

const SANMA_WIRE_VALUE = 1;
const MODE_PARAM = "mode";

export function gameModeOf(wireValue: number | undefined): GameMode {
    if (wireValue === undefined) {
        return FOUR_PLAYER;
    }
    if (wireValue === SANMA_WIRE_VALUE) {
        return SANMA;
    }
    throw new RangeError(`Unknown game mode: ${wireValue}`);
}

export function gameModeOfQuery(params: URLSearchParams): GameMode {
    return GAME_MODES.find(({ id }) => id === params.get(MODE_PARAM)) ?? FOUR_PLAYER;
}

export function setQueryGameMode(params: URLSearchParams, { id }: GameMode): void {
    if (id !== FOUR_PLAYER.id) {
        params.set(MODE_PARAM, id);
    }
}

export function gameModeOfStoredType(storedGameType: string): GameMode {
    return (
        GAME_MODES.find(({ storedGameTypes }) =>
            Object.values(storedGameTypes).includes(storedGameType),
        ) ?? FOUR_PLAYER
    );
}

export function gameLengthOfStoredType(storedGameType: string): GameLength | null {
    const { storedGameTypes } = gameModeOfStoredType(storedGameType);
    return GAME_LENGTHS.find((length) => storedGameTypes[length] === storedGameType) ?? null;
}
