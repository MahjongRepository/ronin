import { type MessageKey } from "@/i18n";

export interface GameMode {
    readonly gameType: "hanchan" | "sanma_hanchan";
    readonly labelKey: MessageKey;
    readonly seatCount: number;
}

export const FOUR_PLAYER = {
    gameType: "hanchan",
    labelKey: "game_type.hanchan",
    seatCount: 4,
} as const satisfies GameMode;

export const SANMA = {
    gameType: "sanma_hanchan",
    labelKey: "game_type.sanma_hanchan",
    seatCount: 3,
} as const satisfies GameMode;

export const GAME_MODES: readonly GameMode[] = [FOUR_PLAYER, SANMA];

export function gameModeOfType(gameType: string | null): GameMode | null {
    return GAME_MODES.find((mode) => mode.gameType === gameType) ?? null;
}
