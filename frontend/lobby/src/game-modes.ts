import { type MessageKey } from "@/i18n";

interface GameModeShape {
    readonly gameType: string;
    readonly labelKey: MessageKey;
    readonly seatCount: number;
}

export const FOUR_PLAYER = {
    gameType: "hanchan",
    labelKey: "game_type.hanchan",
    seatCount: 4,
} as const satisfies GameModeShape;

export const SANMA = {
    gameType: "sanma_hanchan",
    labelKey: "game_type.sanma_hanchan",
    seatCount: 3,
} as const satisfies GameModeShape;

export const GAME_MODES = [FOUR_PLAYER, SANMA] as const;

export type GameMode = (typeof GAME_MODES)[number];

export function gameModeOfType(gameType: string | null): GameMode | null {
    return GAME_MODES.find((mode) => mode.gameType === gameType) ?? null;
}
